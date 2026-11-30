import { query } from '../db.js';

/**
 * Record an action in the audit log.
 * userId = null means the system did it (e.g. the SLA escalation job).
 */
export async function logAudit({ orgId, userId = null, ticketId = null, action, details = {} }, db) {
  await query(
    `INSERT INTO audit_log (org_id, user_id, ticket_id, action, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [orgId, userId, ticketId, action, JSON.stringify(details)],
    db
  );
}
