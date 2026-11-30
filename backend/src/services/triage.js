import { query } from '../db.js';

/**
 * Smart triage — a small machine-learning model, trained on the organization's own past tickets.
 *
 * 1. Category: multinomial Naive Bayes on the words of past ticket titles/descriptions.
 *    P(category | words) ∝ P(category) × Π P(word | category), with Laplace smoothing.
 * 2. Priority: urgency keywords ("outage", "everyone", "cannot work"...) raise it.
 * 3. Duplicates: open tickets from the last 14 days whose words overlap strongly (Jaccard similarity),
 *    which also hints that a major incident may be starting.
 */

const STOP_WORDS = new Set(
  'a an the and or but to of in on at for with from is are was were be been it its this that my our your i we you me not no can cant cannot will would should could have has had do does did please help need issue problem when after before'.split(' ')
);

export function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));
}

const URGENT = { outage: 3, down: 2, everyone: 3, entire: 3, all: 1, production: 3, security: 3, breach: 3, hacked: 3,
  phishing: 2, urgent: 2, asap: 2, critical: 3, 'cannot': 1, unable: 1, blocked: 2, deadline: 1, crashes: 1 };

/** Train the Naive Bayes model for one organization from its ticket history (cached for 5 minutes). */
const cache = new Map();
async function getModel(orgId) {
  const cached = cache.get(orgId);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.model;

  const rows = await query(
    `SELECT t.category_id, t.title, t.description FROM tickets t WHERE t.org_id = $1 AND t.category_id IS NOT NULL`,
    [orgId]
  );
  const categories = await query(
    `SELECT c.id, c.name, tm.name AS team FROM categories c JOIN teams tm ON tm.id = c.team_id WHERE c.org_id = $1`,
    [orgId]
  );
  const model = { categories, docs: {}, wordCounts: {}, totalWords: {}, vocab: new Set(), totalDocs: rows.length };
  for (const c of categories) {
    model.docs[c.id] = 0;
    model.wordCounts[c.id] = {};
    model.totalWords[c.id] = 0;
    // Seed each category with the words of its own name, so a brand-new org still gets suggestions
    for (const w of tokenize(c.name)) {
      model.wordCounts[c.id][w] = (model.wordCounts[c.id][w] || 0) + 2;
      model.totalWords[c.id] += 2;
      model.vocab.add(w);
    }
  }
  for (const row of rows) {
    if (!(row.category_id in model.docs)) continue;
    model.docs[row.category_id] += 1;
    for (const w of tokenize(`${row.title} ${row.description}`)) {
      model.wordCounts[row.category_id][w] = (model.wordCounts[row.category_id][w] || 0) + 1;
      model.totalWords[row.category_id] += 1;
      model.vocab.add(w);
    }
  }
  cache.set(orgId, { at: Date.now(), model });
  return model;
}

/** Score each category for a text; returns [{ id, name, team, confidence }] best first. */
export async function predictCategory(orgId, text) {
  const model = await getModel(orgId);
  const words = tokenize(text);
  const V = model.vocab.size || 1;
  const nCats = model.categories.length || 1;
  const scores = model.categories.map((c) => {
    let logP = Math.log((model.docs[c.id] + 1) / (model.totalDocs + nCats)); // prior
    for (const w of words) {
      logP += Math.log(((model.wordCounts[c.id][w] || 0) + 1) / (model.totalWords[c.id] + V)); // likelihood
    }
    return { ...c, logP };
  });
  // Softmax to turn log-probabilities into confidences that add up to 1
  const max = Math.max(...scores.map((s) => s.logP));
  const exp = scores.map((s) => Math.exp(s.logP - max));
  const sum = exp.reduce((a, b) => a + b, 0);
  return scores
    .map((s, i) => ({ id: s.id, name: s.name, team: s.team, confidence: Math.round((exp[i] / sum) * 100) / 100 }))
    .sort((a, b) => b.confidence - a.confidence);
}

/** Suggest a priority from urgency words. */
export function predictPriority(text) {
  const words = tokenize(text);
  const raw = String(text || '').toLowerCase();
  let score = 0;
  const reasons = [];
  for (const w of words) {
    if (URGENT[w]) {
      score += URGENT[w];
      reasons.push(w);
    }
  }
  if (/can.?t work|cannot work|not able to work/.test(raw)) {
    score += 2;
    reasons.push('cannot work');
  }
  const priority = score >= 5 ? 'P1' : score >= 3 ? 'P2' : 'P3';
  return { priority, reasons: [...new Set(reasons)] };
}

/** Find recent open tickets that look like the same problem. */
export async function findSimilar(orgId, text, { excludeId = null, limit = 5 } = {}) {
  const words = new Set(tokenize(text));
  if (words.size === 0) return [];
  const recent = await query(
    `SELECT t.id, t.title, t.description, t.status, t.created_at, u.name AS requester
     FROM tickets t JOIN users u ON u.id = t.requester_id
     WHERE t.org_id = $1 AND t.status IN ('open', 'in_progress', 'waiting')
       AND t.created_at > now() - interval '14 days' AND ($2::int IS NULL OR t.id <> $2)`,
    [orgId, excludeId]
  );
  return recent
    .map((t) => {
      const other = new Set(tokenize(`${t.title} ${t.description}`));
      const overlap = [...words].filter((w) => other.has(w)).length;
      const similarity = overlap / (words.size + other.size - overlap); // Jaccard
      return { id: t.id, title: t.title, status: t.status, requester: t.requester, created_at: t.created_at, similarity: Math.round(similarity * 100) / 100 };
    })
    .filter((t) => t.similarity >= 0.3)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/** Everything the "Report an issue" form shows while the user types. */
export async function triage(orgId, text) {
  const [categories, similar] = await Promise.all([predictCategory(orgId, text), findSimilar(orgId, text)]);
  return {
    category: categories[0] || null,
    alternatives: categories.slice(1, 3),
    ...predictPriority(text),
    similar,
    possibleMajorIncident: similar.length >= 3,
  };
}

/** Forget a cached model (after new tickets arrive it retrains on its next use). */
export function invalidateModel(orgId) {
  cache.delete(orgId);
}
