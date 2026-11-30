import cron from 'node-cron';
import { query } from '../db.js';
import { logAudit } from './audit.js';
import { sendSlack, sendEmail } from './notify.js';
import { notifyUsers, ticketsChanged } from './realtime.js';

/** Work out a new ticket's SLA deadlines from its organization's policy for that priority. */
export async function getDueDates(orgId, priority, db) {
  const [policy] = await query(
    'SELECT response_minutes, resolution_minutes FROM sla_policies WHERE org_id = $1 AND priority = $2',
    [orgId, priority],
    db
  );
  if (!policy) return { responseDueAt: null, resolutionDueAt: null };
  const now = Date.now();
  return {
    responseDueAt: new Date(now + policy.response_minutes * 60_000),
    resolutionDueAt: new Date(now + policy.resolution_minutes * 60_000),
  };
}

/**
 * Find open tickets that missed their response or resolution deadline,
 * mark them escalated, log it, and alert the team lead (email) and Slack.
 * Returns the escalated tickets.
 */
export async function runEscalationCheck() {
  const overdue = await query(
    `UPDATE tickets SET escalated = true, updated_at = now()
     WHERE escalated = false
       AND status IN ('open', 'in_progress', 'waiting')
       AND ((first_response_at IS NULL AND response_due_at < now())
            OR resolution_due_at < now())
     RETURNING id, org_id, title, priority, team_id, assignee_id, first_response_at, response_due_at, resolution_due_at`
  );

  for (const t of overdue) {
    const missed = !t.first_response_at && t.response_due_at < new Date() ? 'response' : 'resolution';
    await logAudit({ orgId: t.org_id, ticketId: t.id, action: 'ticket.escalated', details: { missed } });

    const leads = await query(
      `SELECT u.id, u.email, tm.name AS team FROM users u JOIN teams tm ON tm.id = u.team_id
       WHERE u.org_id = $1 AND u.team_id = $2 AND u.role = 'team_lead'`,
      [t.org_id, t.team_id]
    );
    const msg = `SLA breach: ticket #${t.id} "${t.title}" (${t.priority}) missed its ${missed} deadline and was escalated.`;
    await sendSlack(`:rotating_light: ${msg}`);
    await notifyUsers(t.org_id, [...leads.map((l) => l.id), t.assignee_id], {
      title: `SLA breach – ticket #${t.id} escalated`,
      body: `${t.title} (${t.priority}) missed its ${missed} deadline`,
      link: `/tickets/${t.id}`,
    });
    ticketsChanged(t.org_id, t.id);
    for (const lead of leads) {
      await sendEmail(lead.email, `[Escalated] Ticket #${t.id}: ${t.title}`, msg);
    }
  }
  return overdue;
}

/**
 * Close tickets that have stayed resolved longer than the organization's auto_close_days.
 * Returns the closed tickets.
 */
export async function runAutoClose() {
  const closed = await query(
    `UPDATE tickets t SET status = 'closed', updated_at = now()
     FROM organizations o
     WHERE o.id = t.org_id AND t.status = 'resolved'
       AND t.resolved_at < now() - make_interval(days => o.auto_close_days)
     RETURNING t.id, t.org_id`
  );
  for (const t of closed) {
    await logAudit({ orgId: t.org_id, ticketId: t.id, action: 'ticket.auto_closed' });
  }
  return closed;
}

/** Background jobs: SLA escalation every minute, auto-close every hour. */
export function startSlaJob() {
  cron.schedule('0 * * * *', () => {
    runAutoClose().catch((err) => console.error('[auto-close] failed:', err.message));
  });
  cron.schedule('* * * * *', () => {
    runEscalationCheck()
      .then((rows) => rows.length && console.log(`[sla] escalated ${rows.length} ticket(s)`))
      .catch((err) => console.error('[sla] check failed:', err.message));
  });
  console.log('[sla] escalation job scheduled (every minute)');
}
