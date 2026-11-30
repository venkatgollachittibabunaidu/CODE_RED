import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/audit.js';
import { runEscalationCheck } from '../services/sla.js';

const router = Router();

/** GET /api/admin/dashboard - analytics for admins and team leads (own organization only). */
router.get('/dashboard', requireRole('admin', 'team_lead'), async (req, res) => {
  const org = req.user.org_id;

  const [totals] = await query(
    `SELECT
       COUNT(*)::int                                                     AS total,
       COUNT(*) FILTER (WHERE status NOT IN ('resolved', 'closed'))::int AS open,
       COUNT(*) FILTER (WHERE escalated)::int                            AS escalated,
       COUNT(*) FILTER (WHERE resolved_at IS NOT NULL)::int              AS resolved,
       ROUND(100.0 * COUNT(*) FILTER (WHERE resolved_at IS NOT NULL AND resolved_at <= resolution_due_at)
             / NULLIF(COUNT(*) FILTER (WHERE resolved_at IS NOT NULL), 0), 1)::float AS sla_met_pct,
       ROUND((AVG(EXTRACT(EPOCH FROM (resolved_at - created_at))) / 3600)::numeric, 1)::float AS avg_resolution_hours,
       ROUND(AVG(csat_rating)::numeric, 2)::float                       AS csat_avg,
       COUNT(csat_rating)::int                                          AS csat_responses,
       COUNT(*) FILTER (WHERE status = 'pending_approval')::int         AS pending_approval,
       COUNT(*) FILTER (WHERE type = 'request')::int                    AS requests
     FROM tickets WHERE org_id = $1`,
    [org]
  );
  const byStatus = await query(
    `SELECT status, COUNT(*)::int AS count FROM tickets WHERE org_id = $1 GROUP BY status ORDER BY status`,
    [org]
  );
  const byTeam = await query(
    `SELECT tm.name AS team,
            COUNT(t.id) FILTER (WHERE t.status NOT IN ('resolved', 'closed'))::int AS open,
            COUNT(t.id) FILTER (WHERE t.escalated)::int AS escalated
     FROM teams tm LEFT JOIN tickets t ON t.team_id = tm.id
     WHERE tm.org_id = $1 GROUP BY tm.name ORDER BY tm.name`,
    [org]
  );
  const byPriority = await query(
    `SELECT priority, COUNT(*)::int AS count FROM tickets WHERE org_id = $1 GROUP BY priority ORDER BY priority`,
    [org]
  );
  const agents = await query(
    `SELECT u.name AS agent,
            COUNT(t.id) FILTER (WHERE t.status NOT IN ('resolved', 'closed', 'rejected'))::int AS open,
            COUNT(t.id) FILTER (WHERE t.status IN ('resolved', 'closed'))::int AS resolved,
            ROUND(AVG(t.csat_rating)::numeric, 1)::float AS csat
     FROM users u LEFT JOIN tickets t ON t.assignee_id = u.id
     WHERE u.org_id = $1 AND u.role IN ('agent', 'team_lead')
     GROUP BY u.name ORDER BY resolved DESC, u.name`,
    [org]
  );
  res.json({ totals, byStatus, byTeam, byPriority, agents });
});

/** GET /api/admin/trends - time series and breakdowns for the analytics charts (last 30 days). */
router.get('/trends', requireRole('admin', 'team_lead'), async (req, res) => {
  const org = req.user.org_id;
  const daily = await query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS day,
            (SELECT COUNT(*)::int FROM tickets t WHERE t.org_id = $1 AND t.created_at::date = d) AS created,
            (SELECT COUNT(*)::int FROM tickets t WHERE t.org_id = $1 AND t.resolved_at::date = d) AS resolved
     FROM generate_series(current_date - 29, current_date, interval '1 day') AS g(d)
     ORDER BY d`,
    [org]
  );
  const slaByPriority = await query(
    `SELECT priority,
            COUNT(*)::int AS resolved,
            ROUND(100.0 * COUNT(*) FILTER (WHERE resolved_at <= resolution_due_at) / NULLIF(COUNT(*), 0), 1)::float AS met_pct,
            ROUND(AVG(EXTRACT(EPOCH FROM (first_response_at - created_at)) / 60)::numeric, 0)::float AS avg_response_min
     FROM tickets WHERE org_id = $1 AND resolved_at IS NOT NULL GROUP BY priority ORDER BY priority`,
    [org]
  );
  const byCategory = await query(
    `SELECT c.name AS category, COUNT(t.id)::int AS count
     FROM categories c LEFT JOIN tickets t ON t.category_id = c.id AND t.created_at > now() - interval '30 days'
     WHERE c.org_id = $1 GROUP BY c.name ORDER BY count DESC`,
    [org]
  );
  const csat = await query(
    `SELECT r AS rating, (SELECT COUNT(*)::int FROM tickets t WHERE t.org_id = $1 AND t.csat_rating = r) AS count
     FROM generate_series(1, 5) AS r ORDER BY r`,
    [org]
  );
  const topIssues = await query(
    `SELECT title, COUNT(*)::int AS count FROM tickets
     WHERE org_id = $1 AND created_at > now() - interval '30 days'
     GROUP BY title ORDER BY count DESC, title LIMIT 6`,
    [org]
  );
  res.json({ daily, slaByPriority, byCategory, csat, topIssues });
});

/** GET /api/admin/audit - latest 50 audit entries for the organization. */
router.get('/audit', requireRole('admin'), async (req, res) => {
  res.json(
    await query(
      `SELECT al.id, al.action, al.details, al.ticket_id, al.created_at, COALESCE(u.name, 'System') AS actor
       FROM audit_log al LEFT JOIN users u ON u.id = al.user_id
       WHERE al.org_id = $1 ORDER BY al.created_at DESC, al.id DESC LIMIT 50`,
      [req.user.org_id]
    )
  );
});

/** GET /api/admin/sla-policies */
router.get('/sla-policies', requireRole('admin', 'team_lead'), async (req, res) => {
  res.json(
    await query('SELECT priority, response_minutes, resolution_minutes FROM sla_policies WHERE org_id = $1 ORDER BY priority', [
      req.user.org_id,
    ])
  );
});

/** PUT /api/admin/sla-policies/:priority - each organization configures its own SLA targets. */
router.put('/sla-policies/:priority', requireRole('admin'), async (req, res) => {
  const response = Number(req.body.response_minutes);
  const resolution = Number(req.body.resolution_minutes);
  if (!(response > 0) || !(resolution > 0)) return res.status(400).json({ error: 'Minutes must be positive numbers' });
  const [policy] = await query(
    `UPDATE sla_policies SET response_minutes = $1, resolution_minutes = $2
     WHERE org_id = $3 AND priority = $4 RETURNING priority, response_minutes, resolution_minutes`,
    [response, resolution, req.user.org_id, req.params.priority]
  );
  if (!policy) return res.status(404).json({ error: 'Unknown priority' });
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'sla.policy_updated', details: policy });
  res.json(policy);
});

/** POST /api/admin/sla-check - run the escalation check now (handy for the demo). */
router.post('/sla-check', requireRole('admin'), async (req, res) => {
  const escalated = await runEscalationCheck();
  // Only report this organization's tickets back to the caller
  res.json({ escalated: escalated.filter((t) => t.org_id === req.user.org_id).map((t) => t.id) });
});

/* ---------------- User management (admins) ---------------- */

const ROLES = ['employee', 'agent', 'team_lead', 'admin'];

/** GET /api/admin/users */
router.get('/users', requireRole('admin'), async (req, res) => {
  res.json(
    await query(
      `SELECT u.id, u.email, u.name, u.role, u.team_id, u.manager_id, t.name AS team, m.name AS manager
       FROM users u LEFT JOIN teams t ON t.id = u.team_id LEFT JOIN users m ON m.id = u.manager_id
       WHERE u.org_id = $1 ORDER BY u.role, u.name`,
      [req.user.org_id]
    )
  );
});

/** Validate a user's role, team and manager against this organization. Returns an error message or null. */
async function checkUserFields(orgId, { role, team_id, manager_id }) {
  if (!ROLES.includes(role)) return 'Invalid role';
  if (team_id) {
    const [team] = await query('SELECT id FROM teams WHERE id = $1 AND org_id = $2', [team_id, orgId]);
    if (!team) return 'Invalid team';
  }
  if (manager_id) {
    const [manager] = await query('SELECT id FROM users WHERE id = $1 AND org_id = $2', [manager_id, orgId]);
    if (!manager) return 'Invalid manager';
  }
  return null;
}

/** POST /api/admin/users - add one user. */
router.post('/users', requireRole('admin'), async (req, res) => {
  const { email, name, role = 'employee', team_id = null, manager_id = null } = req.body;
  if (!email || !name) return res.status(400).json({ error: 'Email and name are required' });
  const problem = await checkUserFields(req.user.org_id, { role, team_id, manager_id });
  if (problem) return res.status(400).json({ error: problem });
  try {
    const [user] = await query(
      `INSERT INTO users (org_id, email, name, role, team_id, manager_id) VALUES ($1, lower($2), $3, $4, $5, $6) RETURNING *`,
      [req.user.org_id, email, name, role, team_id || null, manager_id || null]
    );
    await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'user.created', details: { email: user.email, role } });
    res.status(201).json(user);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'A user with that email already exists' });
    throw err;
  }
});

/** PATCH /api/admin/users/:id - change role, team or manager. */
router.patch('/users/:id', requireRole('admin'), async (req, res) => {
  const [existing] = await query('SELECT * FROM users WHERE id = $1 AND org_id = $2', [req.params.id, req.user.org_id]);
  if (!existing) return res.status(404).json({ error: 'User not found' });
  const next = {
    role: req.body.role ?? existing.role,
    team_id: req.body.team_id === undefined ? existing.team_id : req.body.team_id || null,
    manager_id: req.body.manager_id === undefined ? existing.manager_id : req.body.manager_id || null,
  };
  if (Number(next.manager_id) === existing.id) return res.status(400).json({ error: 'A user cannot manage themselves' });
  const problem = await checkUserFields(req.user.org_id, next);
  if (problem) return res.status(400).json({ error: problem });
  const [user] = await query(
    'UPDATE users SET role = $1, team_id = $2, manager_id = $3 WHERE id = $4 RETURNING *',
    [next.role, next.team_id, next.manager_id, existing.id]
  );
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'user.updated', details: { email: user.email, ...next } });
  res.json(user);
});

/**
 * POST /api/admin/users/import - bulk onboarding from CSV text.
 * Header: email,name,role,team   (team = team name, optional). Existing emails are skipped.
 */
router.post('/users/import', requireRole('admin'), async (req, res) => {
  const lines = String(req.body.csv || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return res.status(400).json({ error: 'CSV needs a header row and at least one user' });
  const header = lines[0].toLowerCase().split(',').map((h) => h.trim());
  const col = (name) => header.indexOf(name);
  if (col('email') < 0 || col('name') < 0) return res.status(400).json({ error: 'Header must include email and name' });

  const teams = await query('SELECT id, lower(name) AS name FROM teams WHERE org_id = $1', [req.user.org_id]);
  const created = [];
  const skipped = [];
  for (const [i, line] of lines.slice(1).entries()) {
    const cells = line.split(',').map((c) => c.trim());
    const email = cells[col('email')]?.toLowerCase();
    const name = cells[col('name')];
    const role = (col('role') >= 0 && cells[col('role')]) || 'employee';
    const teamName = col('team') >= 0 ? cells[col('team')]?.toLowerCase() : '';
    const team = teams.find((t) => t.name === teamName);
    if (!email || !name || !ROLES.includes(role) || (teamName && !team)) {
      skipped.push({ row: i + 2, reason: 'invalid row' });
      continue;
    }
    const rows = await query(
      `INSERT INTO users (org_id, email, name, role, team_id) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING RETURNING email`,
      [req.user.org_id, email, name, role, team?.id ?? null]
    );
    if (rows.length) created.push(email);
    else skipped.push({ row: i + 2, reason: 'email already exists' });
  }
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'user.imported', details: { created: created.length, skipped: skipped.length } });
  res.json({ created, skipped });
});

/** GET /api/admin/export/tickets.csv - download all tickets for reporting. */
router.get('/export/tickets.csv', requireRole('admin', 'team_lead'), async (req, res) => {
  const rows = await query(
    `SELECT t.id, t.type, t.title, t.status, t.priority, c.name AS category, tm.name AS team,
            r.name AS requester, a.name AS assignee, t.escalated, t.csat_rating,
            t.created_at, t.first_response_at, t.resolved_at, t.response_due_at, t.resolution_due_at
     FROM tickets t LEFT JOIN categories c ON c.id = t.category_id LEFT JOIN teams tm ON tm.id = t.team_id
     JOIN users r ON r.id = t.requester_id LEFT JOIN users a ON a.id = t.assignee_id
     WHERE t.org_id = $1 ORDER BY t.id`,
    [req.user.org_id]
  );
  const columns = ['id', 'type', 'title', 'status', 'priority', 'category', 'team', 'requester', 'assignee',
    'escalated', 'csat_rating', 'created_at', 'first_response_at', 'resolved_at', 'response_due_at', 'resolution_due_at'];
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const text = v instanceof Date ? v.toISOString() : String(v);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const csv = [columns.join(','), ...rows.map((r) => columns.map((c) => cell(r[c])).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="tickets.csv"');
  res.send(csv);
});

export default router;
