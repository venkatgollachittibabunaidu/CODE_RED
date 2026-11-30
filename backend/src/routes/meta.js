import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware/auth.js';

// Reference data for forms and dropdowns. Everything is scoped to the user's organization.
const router = Router();

/** GET /api/categories */
router.get('/categories', async (req, res) => {
  res.json(
    await query(
      `SELECT c.id, c.name, t.name AS team FROM categories c JOIN teams t ON t.id = c.team_id
       WHERE c.org_id = $1 ORDER BY c.name`,
      [req.user.org_id]
    )
  );
});

/** GET /api/agents - people tickets can be assigned to */
router.get('/agents', async (req, res) => {
  res.json(
    await query(
      `SELECT u.id, u.name, u.role, t.name AS team FROM users u LEFT JOIN teams t ON t.id = u.team_id
       WHERE u.org_id = $1 AND u.role IN ('agent', 'team_lead') ORDER BY t.name, u.name`,
      [req.user.org_id]
    )
  );
});

/**
 * GET /api/kb?q=vpn not working
 * Knowledge-base suggestions: articles whose title or body contains any word (3+ letters) of the query,
 * ranked by how many words match.
 */
router.get('/kb', async (req, res) => {
  const words = String(req.query.q || '')
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length >= 3)
    .slice(0, 8);

  if (words.length === 0) {
    return res.json(await query('SELECT id, title, body FROM kb_articles WHERE org_id = $1 ORDER BY title', [req.user.org_id]));
  }
  const score = words.map((_, i) => `(CASE WHEN lower(title || ' ' || body) LIKE $${i + 2} THEN 1 ELSE 0 END)`).join(' + ');
  const articles = await query(
    `SELECT id, title, body, (${score}) AS score FROM kb_articles
     WHERE org_id = $1 AND (${score}) > 0 ORDER BY score DESC, title LIMIT 5`,
    [req.user.org_id, ...words.map((w) => `%${w}%`)]
  );
  res.json(articles);
});

/** GET /api/teams */
router.get('/teams', async (req, res) => {
  res.json(await query('SELECT id, name FROM teams WHERE org_id = $1 ORDER BY name', [req.user.org_id]));
});

/** GET /api/people - everyone in the organization (for assigning devices, choosing managers). IT staff only. */
router.get('/people', requireRole('agent', 'team_lead', 'admin'), async (req, res) => {
  res.json(await query('SELECT id, name, email, role FROM users WHERE org_id = $1 ORDER BY name', [req.user.org_id]));
});

/** Canned responses: saved replies agents insert with one click. */
router.get('/canned-responses', requireRole('agent', 'team_lead', 'admin'), async (req, res) => {
  res.json(await query('SELECT id, title, body FROM canned_responses WHERE org_id = $1 ORDER BY title', [req.user.org_id]));
});

router.post('/canned-responses', requireRole('team_lead', 'admin'), async (req, res) => {
  const { title, body } = req.body;
  if (!title || !body) return res.status(400).json({ error: 'Title and text are required' });
  const [row] = await query('INSERT INTO canned_responses (org_id, title, body) VALUES ($1, $2, $3) RETURNING *', [req.user.org_id, title, body]);
  res.status(201).json(row);
});

router.delete('/canned-responses/:id', requireRole('team_lead', 'admin'), async (req, res) => {
  await query('DELETE FROM canned_responses WHERE id = $1 AND org_id = $2', [req.params.id, req.user.org_id]);
  res.status(204).end();
});

export default router;
