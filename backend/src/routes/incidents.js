import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/audit.js';
import { sendEmail, sendSlack } from '../services/notify.js';
import { isStaff } from '../services/tickets.js';
import { emitToOrg, notifyUsers, ticketsChanged } from '../services/realtime.js';

// Major incident management: one outage affects many people. Staff declare it, every employee
// sees a banner, related tickets are linked to it, and resolving it resolves all of them.
const router = Router();

/** GET /api/incidents?status=active */
router.get('/', async (req, res) => {
  const params = [req.user.org_id];
  let where = 'i.org_id = $1';
  if (['active', 'resolved'].includes(req.query.status)) {
    params.push(req.query.status);
    where += ' AND i.status = $2';
  }
  res.json(
    await query(
      `SELECT i.*, u.name AS created_by_name,
              (SELECT COUNT(*)::int FROM tickets t WHERE t.incident_id = i.id) AS ticket_count
       FROM incidents i LEFT JOIN users u ON u.id = i.created_by
       WHERE ${where} ORDER BY i.status, i.created_at DESC`,
      params
    )
  );
});

/** GET /api/incidents/:id - incident with linked tickets (IT staff). */
router.get('/:id', async (req, res) => {
  const [incident] = await query('SELECT * FROM incidents WHERE id = $1 AND org_id = $2', [req.params.id, req.user.org_id]);
  if (!incident) return res.status(404).json({ error: 'Incident not found' });
  const tickets = isStaff(req.user)
    ? await query(
        `SELECT t.id, t.title, t.status, t.priority, u.name AS requester FROM tickets t JOIN users u ON u.id = t.requester_id
         WHERE t.incident_id = $1 AND t.org_id = $2 ORDER BY t.created_at`,
        [incident.id, req.user.org_id]
      )
    : [];
  res.json({ ...incident, tickets });
});

/** POST /api/incidents - declare a major incident (admins and team leads). */
router.post('/', requireRole('admin', 'team_lead'), async (req, res) => {
  const { title, message = '', severity = 'major' } = req.body;
  if (!title) return res.status(400).json({ error: 'Title is required' });
  if (!['minor', 'major', 'critical'].includes(severity)) return res.status(400).json({ error: 'Invalid severity' });
  const [incident] = await query(
    `INSERT INTO incidents (org_id, title, message, severity, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [req.user.org_id, title, message, severity, req.user.id]
  );
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'incident.declared', details: { title, severity } });
  emitToOrg(req.user.org_id, { type: 'incident', incident });
  await sendSlack(`:rotating_light: ${severity.toUpperCase()} incident declared: ${title}. ${message}`);
  res.status(201).json(incident);
});

/** POST /api/incidents/:id/resolve - end the incident and resolve every linked open ticket. */
router.post('/:id/resolve', requireRole('admin', 'team_lead'), async (req, res) => {
  const user = req.user;
  const [incident] = await query(`SELECT * FROM incidents WHERE id = $1 AND org_id = $2 AND status = 'active'`, [req.params.id, user.org_id]);
  if (!incident) return res.status(404).json({ error: 'Active incident not found' });
  const note = req.body.note || `The issue "${incident.title}" has been fixed.`;

  const resolved = await withTransaction(async (db) => {
    await query(`UPDATE incidents SET status = 'resolved', resolved_at = now() WHERE id = $1`, [incident.id], db);
    const tickets = await query(
      `UPDATE tickets SET status = 'resolved', resolved_at = now(), updated_at = now()
       WHERE incident_id = $1 AND org_id = $2 AND status IN ('open', 'in_progress', 'waiting')
       RETURNING id, title, requester_id`,
      [incident.id, user.org_id],
      db
    );
    for (const t of tickets) {
      await query(`INSERT INTO comments (org_id, ticket_id, author_id, body) VALUES ($1, $2, $3, $4)`, [user.org_id, t.id, user.id, note], db);
      await logAudit({ orgId: user.org_id, userId: user.id, ticketId: t.id, action: 'ticket.status_changed', details: { to: 'resolved', via: `incident #${incident.id}` } }, db);
    }
    await logAudit({ orgId: user.org_id, userId: user.id, action: 'incident.resolved', details: { title: incident.title, tickets: tickets.length } }, db);
    return tickets;
  });

  // Tell everyone affected
  emitToOrg(user.org_id, { type: 'incident', incident: { ...incident, status: 'resolved' } });
  ticketsChanged(user.org_id, null);
  await notifyUsers(user.org_id, resolved.map((t) => t.requester_id), {
    title: `Fixed: ${incident.title}`,
    body: note,
    link: '/tickets',
  });
  for (const t of resolved) {
    const [requester] = await query('SELECT email FROM users WHERE id = $1', [t.requester_id]);
    await sendEmail(requester?.email, `Resolved: ${t.title}`, note);
  }
  await sendSlack(`:white_check_mark: Incident resolved: ${incident.title} (${resolved.length} ticket(s) closed out)`);
  res.json({ resolvedTickets: resolved.map((t) => t.id) });
});

export default router;
