import { query, withTransaction } from '../db.js';
import { logAudit } from './audit.js';
import { pickAgent } from './assignment.js';
import { getDueDates } from './sla.js';
import { sendEmail, sendSlack } from './notify.js';
import { notifyUsers, ticketsChanged } from './realtime.js';

export const PRIORITIES = ['P1', 'P2', 'P3', 'P4'];
export const STATUSES = ['pending_approval', 'open', 'in_progress', 'waiting', 'resolved', 'closed', 'rejected'];
export const STAFF = ['agent', 'team_lead', 'admin'];
export const isStaff = (user) => STAFF.includes(user.role);

/**
 * Which tickets a user may see. ALWAYS limited to their own organization (tenant isolation):
 *  - employee: tickets they raised + requests waiting for their approval
 *  - agent / team lead: their team's tickets + tickets they raised or must approve
 *  - admin: every ticket in the organization
 * Returns a WHERE fragment for alias "t" and its parameters.
 */
export function visibility(user) {
  if (user.role === 'employee') {
    return { where: 't.org_id = $1 AND (t.requester_id = $2 OR t.approver_id = $2)', params: [user.org_id, user.id] };
  }
  if (user.role === 'agent' || user.role === 'team_lead') {
    return {
      where: 't.org_id = $1 AND (t.team_id = $2 OR t.requester_id = $3 OR t.approver_id = $3)',
      params: [user.org_id, user.team_id, user.id],
    };
  }
  return { where: 't.org_id = $1', params: [user.org_id] };
}

export const TICKET_SELECT = `
  SELECT t.*, c.name AS category, tm.name AS team,
         r.name AS requester, r.email AS requester_email,
         a.name AS assignee, a.email AS assignee_email,
         ap.name AS approver, ap.email AS approver_email,
         ci.name AS catalog_item,
         s.tag AS asset_tag, s.name AS asset_name,
         i.title AS incident_title, i.status AS incident_status
  FROM tickets t
  LEFT JOIN categories c     ON c.id = t.category_id
  LEFT JOIN teams tm         ON tm.id = t.team_id
  JOIN users r               ON r.id = t.requester_id
  LEFT JOIN users a          ON a.id = t.assignee_id
  LEFT JOIN users ap         ON ap.id = t.approver_id
  LEFT JOIN catalog_items ci ON ci.id = t.catalog_item_id
  LEFT JOIN assets s         ON s.id = t.asset_id
  LEFT JOIN incidents i      ON i.id = t.incident_id`;

/** Load one ticket if this user may see it, else undefined. */
export async function findVisibleTicket(user, ticketId) {
  const { where, params } = visibility(user);
  const [ticket] = await query(`${TICKET_SELECT} WHERE ${where} AND t.id = $${params.length + 1}`, [...params, ticketId]);
  return ticket;
}

/**
 * Send a ticket to IT: assign an agent (round-robin in the ticket's team) and start its SLA clock.
 * Used when a ticket is created, and when a service request is approved.
 */
export async function routeTicket(db, { ticketId, orgId, teamId, priority }) {
  const agent = await pickAgent(orgId, teamId, db);
  const { responseDueAt, resolutionDueAt } = await getDueDates(orgId, priority, db);
  await query(
    `UPDATE tickets SET status = 'open', assignee_id = $1, response_due_at = $2, resolution_due_at = $3, updated_at = now()
     WHERE id = $4`,
    [agent?.id ?? null, responseDueAt, resolutionDueAt, ticketId],
    db
  );
  if (agent) {
    await logAudit({ orgId, ticketId, action: 'ticket.assigned', details: { to: agent.name, by: 'auto (round-robin)' } }, db);
  }
  return agent;
}

/** Email the assignee and alert Slack for P1s. Runs after the transaction commits. */
export async function notifyRouted(ticket) {
  await notifyUsers(ticket.org_id, [ticket.assignee_id], {
    title: `New ${ticket.priority} ticket assigned to you`,
    body: `#${ticket.id} ${ticket.title}`,
    link: `/tickets/${ticket.id}`,
  });
  ticketsChanged(ticket.org_id, ticket.id);
  if (ticket.assignee_email) {
    await sendEmail(ticket.assignee_email, `[New ${ticket.priority}] Ticket #${ticket.id}: ${ticket.title}`,
      `A new ticket was assigned to you.\n\n${ticket.title}\n${ticket.description}`);
  }
  if (ticket.priority === 'P1') {
    await sendSlack(`:fire: New P1 ticket #${ticket.id} "${ticket.title}" -> ${ticket.team} (${ticket.assignee || 'unassigned'})`);
  }
}

/**
 * Create a ticket. If `approverId` is given the ticket waits for that manager's approval;
 * otherwise it is routed to IT straight away.
 */
export async function createTicket(user, { type = 'incident', title, description = '', categoryId, priority, assetId = null, catalogItemId = null, approverId = null }) {
  const [category] = await query('SELECT id, team_id FROM categories WHERE id = $1 AND org_id = $2', [categoryId, user.org_id]);
  if (!category) throw Object.assign(new Error('Invalid category'), { status: 400 });

  const ticketId = await withTransaction(async (db) => {
    const [row] = await query(
      `INSERT INTO tickets (org_id, type, title, description, category_id, catalog_item_id, asset_id, priority,
                            requester_id, team_id, approver_id, approval_status, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [user.org_id, type, title.trim(), description, category.id, catalogItemId, assetId, priority, user.id,
       category.team_id, approverId, approverId ? 'pending' : null, approverId ? 'pending_approval' : 'open'],
      db
    );
    await logAudit({ orgId: user.org_id, userId: user.id, ticketId: row.id, action: 'ticket.created', details: { priority, type } }, db);
    if (approverId) {
      await logAudit({ orgId: user.org_id, ticketId: row.id, action: 'approval.requested', details: {} }, db);
    } else {
      await routeTicket(db, { ticketId: row.id, orgId: user.org_id, teamId: category.team_id, priority });
    }
    return row.id;
  });

  const ticket = await findVisibleTicket(user, ticketId);
  if (approverId) {
    await notifyUsers(user.org_id, [approverId], {
      title: 'Approval needed',
      body: `${user.name} requested "${ticket.title}"`,
      link: `/tickets/${ticket.id}`,
    });
    ticketsChanged(user.org_id, ticket.id);
    await sendEmail(ticket.approver_email, `Approval needed: ${ticket.title}`,
      `${user.name} requested "${ticket.title}". Please approve or reject it in the Helpdesk (Approvals page).`);
  } else {
    await notifyRouted(ticket);
  }
  return ticket;
}
