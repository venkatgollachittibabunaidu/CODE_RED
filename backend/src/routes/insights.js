import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { addClient } from '../services/realtime.js';
import { triage } from '../services/triage.js';
import { isStaff, visibility } from '../services/tickets.js';

const router = Router();

/**
 * GET /api/events?token=... - live updates (Server-Sent Events).
 * Browsers can't set headers on EventSource, so the token comes in the query string.
 */
export function eventsHandler(req, res) {
  let user;
  try {
    user = jwt.verify(String(req.query.token || ''), process.env.JWT_SECRET || 'dev-secret-change-me');
  } catch {
    return res.status(401).end();
  }
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ type: 'connected' })}\n\n`);
  const remove = addClient(user, res);
  req.on('close', remove);
}

/** GET /api/triage?text=... - ML suggestions while an employee types a ticket. */
router.get('/triage', async (req, res) => {
  const text = String(req.query.text || '').slice(0, 2000);
  if (text.trim().length < 3) return res.json({ category: null, alternatives: [], priority: 'P3', reasons: [], similar: [] });
  res.json(await triage(req.user.org_id, text));
});

/** GET /api/search?q=... - global search across tickets, assets and help articles. */
router.get('/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json({ tickets: [], assets: [], articles: [] });
  const like = `%${q}%`;
  const user = req.user;

  const { where, params } = visibility(user);
  const idMatch = /^#?\d+$/.test(q) ? Number(q.replace('#', '')) : -1;
  const tickets = await query(
    `SELECT t.id, t.title, t.status, t.priority FROM tickets t
     WHERE ${where} AND (t.title ILIKE $${params.length + 1} OR t.id = $${params.length + 2})
     ORDER BY t.created_at DESC LIMIT 8`,
    [...params, like, idMatch]
  );
  const assets = await query(
    `SELECT s.id, s.tag, s.name, u.name AS assigned_name FROM assets s LEFT JOIN users u ON u.id = s.assigned_to
     WHERE s.org_id = $1 AND ($2 OR s.assigned_to = $3) AND (s.tag ILIKE $4 OR s.name ILIKE $4 OR u.name ILIKE $4)
     ORDER BY s.tag LIMIT 5`,
    [user.org_id, isStaff(user), user.id, like]
  );
  const articles = await query(
    `SELECT id, title, body FROM kb_articles WHERE org_id = $1 AND (title ILIKE $2 OR body ILIKE $2) LIMIT 5`,
    [user.org_id, like]
  );
  res.json({ tickets, assets, articles });
});

/** GET /api/notifications - latest notifications + unread count. */
router.get('/notifications', async (req, res) => {
  const items = await query(
    'SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30',
    [req.user.id]
  );
  const [{ unread }] = await query('SELECT COUNT(*)::int AS unread FROM notifications WHERE user_id = $1 AND read = false', [req.user.id]);
  res.json({ items, unread });
});

/** POST /api/notifications/read-all */
router.post('/notifications/read-all', async (req, res) => {
  await query('UPDATE notifications SET read = true WHERE user_id = $1 AND read = false', [req.user.id]);
  res.json({ ok: true });
});

/** POST /api/notifications/:id/read */
router.post('/notifications/:id/read', async (req, res) => {
  await query('UPDATE notifications SET read = true WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
  res.json({ ok: true });
});

export default router;
