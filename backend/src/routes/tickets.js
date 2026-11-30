import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/audit.js';
import { sendEmail } from '../services/notify.js';
import { notifyUsers, ticketsChanged } from '../services/realtime.js';
import {
  PRIORITIES, STATUSES, STAFF, isStaff, visibility, TICKET_SELECT,
  findVisibleTicket, createTicket, routeTicket, notifyRouted,
} from '../services/tickets.js';

const router = Router();

/** GET /api/tickets?status=open&mine=true&type=request - list tickets the user may see. */
router.get('/', async (req, res) => {
  const { where, params } = visibility(req.user);
  const filters = [where];
  if (STATUSES.includes(req.query.status)) {
    params.push(req.query.status);
    filters.push(`t.status = $${params.length}`);
  }
  if (['incident', 'request'].includes(req.query.type)) {
    params.push(req.query.type);
    filters.push(`t.type = $${params.length}`);
  }
  if (req.query.mine === 'true') {
    params.push(req.user.id);
    filters.push(`t.assignee_id = $${params.length}`);
  }
  const tickets = await query(
    `${TICKET_SELECT} WHERE ${filters.join(' AND ')}
     ORDER BY t.escalated DESC, t.status IN ('resolved', 'closed', 'rejected'), t.priority, t.created_at DESC`,
    params
  );
  res.json(tickets);
});

/**
 * POST /api/tickets - report a problem (an "incident" ticket).
 * Category -> team, round-robin -> agent, priority -> SLA deadlines.
 */
router.post('/', async (req, res) => {
  const { title, description = '', category_id, priority = 'P3', asset_id } = req.body;
  if (!title || !title.trim()) return res.status(400).json({ error: 'Title is required' });
  if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });

  // An attached asset must belong to this organization (and to the requester, for employees)
  let assetId = null;
  if (asset_id) {
    const [asset] = await query('SELECT id, assigned_to FROM assets WHERE id = $1 AND org_id = $2', [asset_id, req.user.org_id]);
    if (!asset || (req.user.role === 'employee' && asset.assigned_to !== req.user.id)) {
      return res.status(400).json({ error: 'Invalid asset' });
    }
    assetId = asset.id;
  }

  try {
    const ticket = await createTicket(req.user, { title, description, categoryId: category_id, priority, assetId });
    res.status(201).json(ticket);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
});

/** GET /api/tickets/:id - ticket with comments and audit trail. Internal notes are hidden from employees. */
router.get('/:id', async (req, res) => {
  const ticket = await findVisibleTicket(req.user, Number(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  const comments = await query(
    `SELECT cm.id, cm.body, cm.internal, cm.created_at, u.name AS author, u.role AS author_role
     FROM comments cm JOIN users u ON u.id = cm.author_id
     WHERE cm.ticket_id = $1 AND cm.org_id = $2 AND ($3 OR cm.internal = false)
     ORDER BY cm.created_at`,
    [ticket.id, req.user.org_id, isStaff(req.user)]
  );
  const audit = await query(
    `SELECT al.action, al.details, al.created_at, COALESCE(u.name, 'System') AS actor
     FROM audit_log al LEFT JOIN users u ON u.id = al.user_id
     WHERE al.ticket_id = $1 AND al.org_id = $2 ORDER BY al.created_at, al.id`,
    [ticket.id, req.user.org_id]
  );
  res.json({ ...ticket, comments, audit });
});

/** PATCH /api/tickets/:id - staff change status, priority, assignee or linked major incident. */
router.patch('/:id', requireRole(...STAFF), async (req, res) => {
  const user = req.user;
  const ticket = await findVisibleTicket(user, Number(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  if (ticket.status === 'pending_approval') return res.status(409).json({ error: 'Waiting for manager approval' });

  const { status, priority } = req.body;
  const assigneeId = req.body.assignee_id === undefined ? undefined : Number(req.body.assignee_id);
  const incidentId = req.body.incident_id === undefined ? undefined : req.body.incident_id && Number(req.body.incident_id);
  const sets = [];
  const params = [];
  const changes = [];
  const add = (sql, value) => {
    params.push(value);
    sets.push(sql.replace('?', `$${params.length}`));
  };

  if (status !== undefined && status !== ticket.status) {
    if (!STATUSES.includes(status) || ['pending_approval', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }
    add('status = ?', status);
    if (status === 'resolved') sets.push('resolved_at = now()');
    if (status === 'in_progress' && !ticket.first_response_at) sets.push('first_response_at = now()');
    changes.push({ action: 'ticket.status_changed', details: { from: ticket.status, to: status } });
  }
  if (priority !== undefined && priority !== ticket.priority) {
    if (!PRIORITIES.includes(priority)) return res.status(400).json({ error: 'Invalid priority' });
    add('priority = ?', priority);
    changes.push({ action: 'ticket.priority_changed', details: { from: ticket.priority, to: priority } });
  }
  if (assigneeId !== undefined && assigneeId !== ticket.assignee_id) {
    // The new assignee must be an agent or lead in the SAME organization
    const [agent] = await query(
      `SELECT id, name, email FROM users WHERE id = $1 AND org_id = $2 AND role IN ('agent', 'team_lead')`,
      [assigneeId, user.org_id]
    );
    if (!agent) return res.status(400).json({ error: 'Invalid assignee' });
    add('assignee_id = ?', agent.id);
    changes.push({ action: 'ticket.assigned', details: { to: agent.name, by: user.name } });
    await sendEmail(agent.email, `Ticket #${ticket.id} assigned to you`, ticket.title);
    await notifyUsers(user.org_id, [agent.id], { title: `${user.name} assigned you a ticket`, body: `#${ticket.id} ${ticket.title}`, link: `/tickets/${ticket.id}` });
  }
  if (incidentId !== undefined && incidentId !== ticket.incident_id) {
    if (incidentId) {
      const [incident] = await query(`SELECT id, title FROM incidents WHERE id = $1 AND org_id = $2 AND status = 'active'`, [incidentId, user.org_id]);
      if (!incident) return res.status(400).json({ error: 'Invalid incident' });
      changes.push({ action: 'ticket.linked_incident', details: { incident: incident.title } });
    } else {
      changes.push({ action: 'ticket.unlinked_incident', details: {} });
    }
    add('incident_id = ?', incidentId || null);
  }
  if (sets.length === 0) return res.json(ticket);

  params.push(ticket.id, user.org_id);
  await query(
    `UPDATE tickets SET ${sets.join(', ')}, updated_at = now()
     WHERE id = $${params.length - 1} AND org_id = $${params.length}`,
    params
  );
  for (const c of changes) {
    await logAudit({ orgId: user.org_id, userId: user.id, ticketId: ticket.id, ...c });
  }
  ticketsChanged(user.org_id, ticket.id);
  if (status && status !== ticket.status) {
    await notifyUsers(user.org_id, [ticket.requester_id], {
      title: status === 'resolved' ? 'Your ticket was resolved – rate us!' : `Ticket is now ${status.replace('_', ' ')}`,
      body: `#${ticket.id} ${ticket.title}`,
      link: `/tickets/${ticket.id}`,
    });
    await sendEmail(ticket.requester_email, `Ticket #${ticket.id} is now ${status.replace('_', ' ')}`,
      `Your ticket "${ticket.title}" changed from ${ticket.status} to ${status}.` +
      (status === 'resolved' ? '\n\nPlease rate the support you received in the Helpdesk.' : ''));
  }
  res.json(await findVisibleTicket(user, ticket.id));
});

/** POST /api/tickets/:id/comments - add a reply, or an internal note (staff only). */
router.post('/:id/comments', async (req, res) => {
  const user = req.user;
  const ticket = await findVisibleTicket(user, Number(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  const body = (req.body.body || '').trim();
  const internal = req.body.internal === true;
  if (!body) return res.status(400).json({ error: 'Comment cannot be empty' });
  if (internal && !isStaff(user)) return res.status(403).json({ error: 'Only IT staff can add internal notes' });

  const [comment] = await query(
    `INSERT INTO comments (org_id, ticket_id, author_id, body, internal) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
    [user.org_id, ticket.id, user.id, body, internal]
  );
  // A public reply from IT counts as the first response for the SLA
  if (isStaff(user) && !internal && !ticket.first_response_at) {
    await query('UPDATE tickets SET first_response_at = now(), updated_at = now() WHERE id = $1', [ticket.id]);
  }
  await logAudit({ orgId: user.org_id, userId: user.id, ticketId: ticket.id, action: internal ? 'ticket.internal_note' : 'ticket.commented' });

  if (!internal) {
    const otherSide = user.id === ticket.requester_id ? ticket.assignee_id : ticket.requester_id;
    await notifyUsers(user.org_id, [otherSide], { title: `${user.name} replied`, body: body.slice(0, 120), link: `/tickets/${ticket.id}` });
    const notifyEmail = user.id === ticket.requester_id ? ticket.assignee_email : ticket.requester_email;
    await sendEmail(notifyEmail, `New comment on ticket #${ticket.id}`, `${user.name}: ${body}`);
  }
  res.status(201).json(comment);
});

/** POST /api/tickets/:id/approval - the requester's manager approves or rejects a service request. */
router.post('/:id/approval', async (req, res) => {
  const user = req.user;
  const ticket = await findVisibleTicket(user, Number(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  if (ticket.approver_id !== user.id && user.role !== 'admin') return res.status(403).json({ error: 'You are not the approver' });
  if (ticket.approval_status !== 'pending') return res.status(409).json({ error: 'This request was already decided' });

  const { decision, note = '' } = req.body;
  if (!['approved', 'rejected'].includes(decision)) return res.status(400).json({ error: 'Decision must be approved or rejected' });

  await withTransaction(async (db) => {
    await query(
      `UPDATE tickets SET approval_status = $1, approved_at = now(), status = $2, updated_at = now() WHERE id = $3`,
      [decision, decision === 'approved' ? 'open' : 'rejected', ticket.id],
      db
    );
    await logAudit({ orgId: user.org_id, userId: user.id, ticketId: ticket.id, action: `approval.${decision}`, details: { note } }, db);
    if (note.trim()) {
      await query(`INSERT INTO comments (org_id, ticket_id, author_id, body) VALUES ($1, $2, $3, $4)`,
        [user.org_id, ticket.id, user.id, `${decision === 'approved' ? 'Approved' : 'Rejected'}: ${note.trim()}`], db);
    }
    if (decision === 'approved') {
      await routeTicket(db, { ticketId: ticket.id, orgId: user.org_id, teamId: ticket.team_id, priority: ticket.priority });
    }
  });

  const updated = await findVisibleTicket(user, ticket.id);
  await notifyUsers(user.org_id, [ticket.requester_id], { title: `Your request was ${decision}`, body: ticket.title, link: `/tickets/${ticket.id}` });
  ticketsChanged(user.org_id, ticket.id);
  await sendEmail(ticket.requester_email, `Your request "${ticket.title}" was ${decision}`,
    `${user.name} ${decision} your request.${note ? `\n\nNote: ${note}` : ''}`);
  if (decision === 'approved') await notifyRouted(updated);
  res.json(updated);
});

/** POST /api/tickets/:id/feedback - the requester rates resolved tickets (CSAT, 1-5 stars), once. */
router.post('/:id/feedback', async (req, res) => {
  const ticket = await findVisibleTicket(req.user, Number(req.params.id));
  if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
  if (ticket.requester_id !== req.user.id) return res.status(403).json({ error: 'Only the requester can rate a ticket' });
  if (!['resolved', 'closed'].includes(ticket.status)) return res.status(409).json({ error: 'You can rate a ticket once it is resolved' });
  if (ticket.csat_rating) return res.status(409).json({ error: 'You already rated this ticket' });

  const rating = Number(req.body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return res.status(400).json({ error: 'Rating must be 1 to 5' });
  await query('UPDATE tickets SET csat_rating = $1, csat_comment = $2 WHERE id = $3', [rating, req.body.comment || null, ticket.id]);
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, ticketId: ticket.id, action: 'ticket.rated', details: { rating } });
  await notifyUsers(req.user.org_id, [ticket.assignee_id], { title: `${req.user.name} rated your support ${'★'.repeat(rating)}`, body: ticket.title, link: `/tickets/${ticket.id}` });
  res.json(await findVisibleTicket(req.user, ticket.id));
});

export default router;
