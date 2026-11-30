import { query } from '../db.js';

/**
 * Round-robin assignment: pick the agent in the team who was assigned
 * least recently (never-assigned agents first), then mark them as just assigned.
 * Returns the agent's user row, or null if the team has no agents.
 */
export async function pickAgent(orgId, teamId, db) {
  const [agent] = await query(
    `SELECT id, name, email FROM users
     WHERE org_id = $1 AND team_id = $2 AND role = 'agent'
     ORDER BY last_assigned_at NULLS FIRST, id
     LIMIT 1
     FOR UPDATE`,
    [orgId, teamId],
    db
  );
  if (!agent) return null;
  await query('UPDATE users SET last_assigned_at = now() WHERE id = $1', [agent.id], db);
  return agent;
}
