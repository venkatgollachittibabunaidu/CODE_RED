import { query } from '../db.js';

/**
 * Real-time updates with Server-Sent Events (SSE).
 * Each open browser tab keeps one HTTP connection to GET /api/events; we push JSON messages down it.
 * clients: Map<userId, Set<{ res, orgId }>>
 */
const clients = new Map();

export function addClient(user, res) {
  if (!clients.has(user.id)) clients.set(user.id, new Set());
  const client = { res, orgId: user.org_id };
  clients.get(user.id).add(client);
  return () => {
    clients.get(user.id)?.delete(client);
    if (clients.get(user.id)?.size === 0) clients.delete(user.id);
  };
}

function send(res, event) {
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

/** Push an event to every connected tab of one user. */
export function emitToUser(userId, event) {
  for (const client of clients.get(userId) || []) send(client.res, event);
}

/** Push an event to everyone connected from one organization (e.g. "tickets changed", "incident declared"). */
export function emitToOrg(orgId, event) {
  for (const set of clients.values()) {
    for (const client of set) if (client.orgId === orgId) send(client.res, event);
  }
}

/**
 * Create in-app notifications (saved in the database) and push them live.
 * userIds may contain null/duplicates; they are cleaned up here.
 */
export async function notifyUsers(orgId, userIds, { title, body = '', link = null }) {
  const unique = [...new Set(userIds.filter(Boolean))];
  for (const userId of unique) {
    const [row] = await query(
      `INSERT INTO notifications (org_id, user_id, title, body, link) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [orgId, userId, title, body, link]
    );
    emitToUser(userId, { type: 'notification', notification: row });
  }
}

/** Tell everyone in the organization that ticket data changed, so open lists and boards refresh. */
export function ticketsChanged(orgId, ticketId) {
  emitToOrg(orgId, { type: 'tickets.changed', ticketId });
}

/** Keep connections alive through proxies. */
setInterval(() => {
  for (const set of clients.values()) for (const client of set) client.res.write(': ping\n\n');
}, 25_000).unref();
