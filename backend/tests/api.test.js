// Functional tests for the Helpdesk API.
// Run with: npm test   (uses the separate helpdesk_test database, which is reset before the tests)
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool, query } from '../src/db.js';
import { runEscalationCheck } from '../src/services/sla.js';

const app = createApp();
const sql = (file) => readFileSync(new URL(`../db/${file}`, import.meta.url), 'utf8');

/** Log in as a seeded demo user and return their token. */
async function login(email) {
  const res = await request(app).post('/api/auth/login').send({ email });
  assert.equal(res.status, 200, `login failed for ${email}`);
  return res.body.token;
}
const as = (token) => ({ Authorization: `Bearer ${token}` });

let acmeEmployee, acmeEmployee2, acmeAgent, acmeAdmin, globexAdmin, vpnCategoryId;

before(async () => {
  await pool.query(sql('schema.sql'));
  await pool.query(sql('seed.sql'));
  acmeEmployee = await login('emp1@acme.com');
  acmeEmployee2 = await login('emp2@acme.com');
  acmeAgent = await login('agent1@acme.com');
  acmeAdmin = await login('admin@acme.com');
  globexAdmin = await login('admin@globex.com');
  [{ id: vpnCategoryId }] = await query(`SELECT id FROM categories WHERE name = 'VPN / Network'`);
});

after(() => pool.end());

describe('Authentication & access control', () => {
  test('health check works without login', async () => {
    const res = await request(app).get('/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.organizations, 2);
  });

  test('protected routes reject requests without a token', async () => {
    const res = await request(app).get('/api/tickets');
    assert.equal(res.status, 401);
  });

  test('unknown users cannot log in', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'nobody@acme.com' });
    assert.equal(res.status, 401);
  });

  test('employees cannot open the admin dashboard', async () => {
    const res = await request(app).get('/api/admin/dashboard').set(as(acmeEmployee));
    assert.equal(res.status, 403);
  });
});

describe('Ticket workflow', () => {
  let ticketId;

  test('creating a ticket auto-assigns it to the right team and sets SLA deadlines', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(acmeEmployee))
      .send({ title: 'VPN not working', description: 'Cannot connect from home', category_id: vpnCategoryId, priority: 'P1' });
    assert.equal(res.status, 201);
    assert.equal(res.body.team, 'Network');
    assert.ok(res.body.assignee, 'ticket should have an assignee');
    assert.ok(res.body.response_due_at && res.body.resolution_due_at, 'SLA deadlines should be set');
    ticketId = res.body.id;
  });

  test('round-robin gives the next ticket to a different agent', async () => {
    const first = await request(app).get(`/api/tickets/${ticketId}`).set(as(acmeEmployee));
    const res = await request(app)
      .post('/api/tickets')
      .set(as(acmeEmployee))
      .send({ title: 'Wi-Fi drops in room 4', category_id: vpnCategoryId, priority: 'P3' });
    assert.equal(res.status, 201);
    assert.notEqual(res.body.assignee_id, first.body.assignee_id);
  });

  test('a ticket must have a title', async () => {
    const res = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ category_id: vpnCategoryId });
    assert.equal(res.status, 400);
  });

  test('employees cannot change ticket status', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}`).set(as(acmeEmployee)).send({ status: 'resolved' });
    assert.equal(res.status, 403);
  });

  test("an agent's comment records the first response", async () => {
    const res = await request(app).post(`/api/tickets/${ticketId}/comments`).set(as(acmeAgent)).send({ body: 'Looking into it' });
    assert.equal(res.status, 201);
    const [row] = await query('SELECT first_response_at FROM tickets WHERE id = $1', [ticketId]);
    assert.ok(row.first_response_at);
  });

  test('resolving a ticket sets resolved_at and writes the audit trail', async () => {
    const res = await request(app).patch(`/api/tickets/${ticketId}`).set(as(acmeAdmin)).send({ status: 'resolved' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'resolved');
    assert.ok(res.body.resolved_at);

    const detail = await request(app).get(`/api/tickets/${ticketId}`).set(as(acmeEmployee));
    const actions = detail.body.audit.map((a) => a.action);
    assert.deepEqual(
      ['ticket.created', 'ticket.assigned', 'ticket.commented', 'ticket.status_changed'].every((a) => actions.includes(a)),
      true
    );
  });

  test('knowledge base suggests matching articles', async () => {
    const res = await request(app).get('/api/kb').query({ q: 'vpn not connecting' }).set(as(acmeEmployee));
    assert.equal(res.status, 200);
    assert.match(res.body[0].title, /VPN/);
  });
});

describe('Multi-tenant isolation', () => {
  let acmeTicketId;

  before(async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(acmeEmployee))
      .send({ title: 'Acme secret ticket', category_id: vpnCategoryId });
    acmeTicketId = res.body.id;
  });

  test("another company's admin cannot read the ticket", async () => {
    const res = await request(app).get(`/api/tickets/${acmeTicketId}`).set(as(globexAdmin));
    assert.equal(res.status, 404);
  });

  test("another company's admin does not see it in their list", async () => {
    const res = await request(app).get('/api/tickets').set(as(globexAdmin));
    assert.ok(res.body.every((t) => t.org_id === 2));
  });

  test("another company's admin cannot update it", async () => {
    const res = await request(app).patch(`/api/tickets/${acmeTicketId}`).set(as(globexAdmin)).send({ status: 'closed' });
    assert.equal(res.status, 404);
  });

  test("employees cannot see a colleague's ticket", async () => {
    const res = await request(app).get(`/api/tickets/${acmeTicketId}`).set(as(acmeEmployee2));
    assert.equal(res.status, 404);
  });

  test('a category from another company is rejected', async () => {
    const res = await request(app).post('/api/tickets').set(as(globexAdmin)).send({ title: 'x', category_id: vpnCategoryId });
    assert.equal(res.status, 400);
  });
});

describe('SLA escalation', () => {
  test('overdue tickets are escalated and logged', async () => {
    const res = await request(app)
      .post('/api/tickets')
      .set(as(acmeEmployee))
      .send({ title: 'Laptop will not boot', category_id: vpnCategoryId, priority: 'P1' });
    // Pretend the response deadline passed 5 minutes ago
    await query(`UPDATE tickets SET response_due_at = now() - interval '5 minutes' WHERE id = $1`, [res.body.id]);

    const escalated = await runEscalationCheck();
    assert.ok(escalated.some((t) => t.id === res.body.id));

    const detail = await request(app).get(`/api/tickets/${res.body.id}`).set(as(acmeAdmin));
    assert.equal(detail.body.escalated, true);
    assert.ok(detail.body.audit.some((a) => a.action === 'ticket.escalated' && a.actor === 'System'));
  });

  test('admins can change their SLA policy', async () => {
    const res = await request(app)
      .put('/api/admin/sla-policies/P1')
      .set(as(acmeAdmin))
      .send({ response_minutes: 1, resolution_minutes: 5 });
    assert.equal(res.status, 200);
    assert.equal(res.body.response_minutes, 1);
  });

  test('the dashboard reports SLA statistics', async () => {
    const res = await request(app).get('/api/admin/dashboard').set(as(acmeAdmin));
    assert.equal(res.status, 200);
    assert.ok(res.body.totals.total >= 4);
    assert.ok(res.body.totals.escalated >= 1);
  });
});

describe('Service requests & manager approval', () => {
  let managerToken, requestId;

  before(async () => {
    managerToken = await login('manager@acme.com');
  });

  test('a request that needs approval waits for the manager', async () => {
    const [{ id: laptopItem }] = await query(`SELECT id FROM catalog_items WHERE org_id = 1 AND name = 'New laptop'`);
    const res = await request(app).post('/api/requests').set(as(acmeEmployee)).send({ catalog_item_id: laptopItem, details: 'Mine is 5 years old' });
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'pending_approval');
    assert.equal(res.body.approver, 'Mona Manager');
    assert.equal(res.body.assignee_id, null);
    requestId = res.body.id;
  });

  test('the manager sees it in their approvals', async () => {
    const res = await request(app).get('/api/approvals').set(as(managerToken));
    assert.ok(res.body.some((t) => t.id === requestId));
  });

  test('IT cannot work on it before approval', async () => {
    const res = await request(app).patch(`/api/tickets/${requestId}`).set(as(acmeAdmin)).send({ status: 'in_progress' });
    assert.equal(res.status, 409);
  });

  test('only the approver can decide', async () => {
    const res = await request(app).post(`/api/tickets/${requestId}/approval`).set(as(acmeEmployee2)).send({ decision: 'approved' });
    assert.equal(res.status, 404); // a colleague cannot even see it
  });

  test('approval routes the request to IT and starts the SLA clock', async () => {
    const res = await request(app).post(`/api/tickets/${requestId}/approval`).set(as(managerToken)).send({ decision: 'approved', note: 'OK' });
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 'open');
    assert.equal(res.body.team, 'Hardware');
    assert.ok(res.body.assignee_id);
    assert.ok(res.body.response_due_at);
  });

  test('a request cannot be decided twice', async () => {
    const res = await request(app).post(`/api/tickets/${requestId}/approval`).set(as(managerToken)).send({ decision: 'rejected' });
    assert.equal(res.status, 409);
  });

  test('requests without approval go straight to IT', async () => {
    const [{ id: vpnItem }] = await query(`SELECT id FROM catalog_items WHERE org_id = 1 AND name = 'VPN access'`);
    const res = await request(app).post('/api/requests').set(as(acmeEmployee)).send({ catalog_item_id: vpnItem });
    assert.equal(res.body.status, 'open');
    assert.ok(res.body.assignee_id);
  });
});

describe('Internal notes & customer satisfaction', () => {
  let ticketId;

  before(async () => {
    const res = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ title: 'Printer offline', category_id: vpnCategoryId });
    ticketId = res.body.id;
  });

  test('employees cannot add internal notes', async () => {
    const res = await request(app).post(`/api/tickets/${ticketId}/comments`).set(as(acmeEmployee)).send({ body: 'hi', internal: true });
    assert.equal(res.status, 403);
  });

  test('internal notes are hidden from the employee', async () => {
    await request(app).post(`/api/tickets/${ticketId}/comments`).set(as(acmeAgent)).send({ body: 'Driver issue, check later', internal: true });
    const staffView = await request(app).get(`/api/tickets/${ticketId}`).set(as(acmeAgent));
    const employeeView = await request(app).get(`/api/tickets/${ticketId}`).set(as(acmeEmployee));
    assert.equal(staffView.body.comments.length, 1);
    assert.equal(employeeView.body.comments.length, 0);
  });

  test('a ticket cannot be rated before it is resolved', async () => {
    const res = await request(app).post(`/api/tickets/${ticketId}/feedback`).set(as(acmeEmployee)).send({ rating: 5 });
    assert.equal(res.status, 409);
  });

  test('the requester rates a resolved ticket once', async () => {
    await request(app).patch(`/api/tickets/${ticketId}`).set(as(acmeAdmin)).send({ status: 'resolved' });
    const first = await request(app).post(`/api/tickets/${ticketId}/feedback`).set(as(acmeEmployee)).send({ rating: 5, comment: 'Fast!' });
    assert.equal(first.status, 200);
    assert.equal(first.body.csat_rating, 5);
    const second = await request(app).post(`/api/tickets/${ticketId}/feedback`).set(as(acmeEmployee)).send({ rating: 1 });
    assert.equal(second.status, 409);
  });
});

describe('Assets', () => {
  test('employees only see their own devices', async () => {
    const res = await request(app).get('/api/assets').set(as(acmeEmployee));
    assert.ok(res.body.length >= 1);
    assert.ok(res.body.every((a) => a.assigned_name === 'Eddie Employee'));
  });

  test("a ticket cannot use someone else's device", async () => {
    const [{ id: priyaLaptop }] = await query(`SELECT id FROM assets WHERE tag = 'ACME-LT-002'`);
    const res = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ title: 'x', category_id: vpnCategoryId, asset_id: priyaLaptop });
    assert.equal(res.status, 400);
  });

  test("another company's admin cannot see Acme assets", async () => {
    const res = await request(app).get('/api/assets').set(as(globexAdmin));
    assert.ok(res.body.every((a) => a.org_id === 2));
  });

  test('admins register a device; duplicate tags are rejected', async () => {
    const body = { tag: 'ACME-LT-099', name: 'Test laptop', type: 'laptop' };
    const first = await request(app).post('/api/assets').set(as(acmeAdmin)).send(body);
    assert.equal(first.status, 201);
    const dup = await request(app).post('/api/assets').set(as(acmeAdmin)).send(body);
    assert.equal(dup.status, 409);
  });
});

describe('Major incidents', () => {
  test('resolving an incident resolves every linked ticket', async () => {
    const incident = await request(app).post('/api/incidents').set(as(acmeAdmin)).send({ title: 'VPN outage', severity: 'critical' });
    assert.equal(incident.status, 201);

    const ids = [];
    for (const title of ['VPN down for me', 'Cannot reach VPN']) {
      const t = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ title, category_id: vpnCategoryId });
      await request(app).patch(`/api/tickets/${t.body.id}`).set(as(acmeAdmin)).send({ incident_id: incident.body.id });
      ids.push(t.body.id);
    }

    const res = await request(app).post(`/api/incidents/${incident.body.id}/resolve`).set(as(acmeAdmin)).send({});
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.resolvedTickets.sort(), ids.sort());
    const [row] = await query('SELECT status FROM tickets WHERE id = $1', [ids[0]]);
    assert.equal(row.status, 'resolved');
  });

  test('employees cannot declare incidents', async () => {
    const res = await request(app).post('/api/incidents').set(as(acmeEmployee)).send({ title: 'x' });
    assert.equal(res.status, 403);
  });
});

describe('User management', () => {
  test('admins bulk-import users from CSV; existing emails are skipped', async () => {
    const csv = 'email,name,role,team\nnew.agent@acme.com,New Agent,agent,Network\nemp1@acme.com,Dup,employee,';
    const res = await request(app).post('/api/admin/users/import').set(as(acmeAdmin)).send({ csv });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.created, ['new.agent@acme.com']);
    assert.equal(res.body.skipped.length, 1);
  });

  test('non-admins cannot manage users', async () => {
    const res = await request(app).post('/api/admin/users').set(as(acmeAgent)).send({ email: 'x@acme.com', name: 'X' });
    assert.equal(res.status, 403);
  });

  test('ticket export downloads a CSV', async () => {
    const res = await request(app).get('/api/admin/export/tickets.csv').set(as(acmeAdmin));
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.text, /^id,type,title/);
  });
});

describe('Smart triage, search, notifications and analytics', () => {
  test('the ML model suggests the right category for a VPN problem', async () => {
    const res = await request(app).get('/api/triage').query({ text: 'VPN keeps disconnecting from home' }).set(as(acmeEmployee));
    assert.equal(res.status, 200);
    assert.equal(res.body.category.name, 'VPN / Network');
    assert.ok(res.body.category.confidence > 0.5);
  });

  test('the model suggests the Hardware category for a laptop problem', async () => {
    const res = await request(app).get('/api/triage').query({ text: 'laptop battery will not charge' }).set(as(acmeEmployee));
    assert.equal(res.body.category.name, 'Laptop / Hardware');
  });

  test('urgent wording raises the suggested priority', async () => {
    const res = await request(app).get('/api/triage').query({ text: 'Production outage, everyone is blocked' }).set(as(acmeEmployee));
    assert.equal(res.body.priority, 'P1');
  });

  test('global search finds tickets and help articles', async () => {
    const res = await request(app).get('/api/search').query({ q: 'VPN' }).set(as(acmeAdmin));
    assert.ok(res.body.tickets.length > 0);
    assert.ok(res.body.articles.length > 0);
  });

    test('assigning a ticket creates an in-app notification for the agent', async () => {
    const res = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ title: 'Notification check', category_id: vpnCategoryId });
    assert.ok(res.body.assignee_id, 'ticket should be assigned');
    // Check the notifications of whichever agent round-robin picked
    const rows = await query(
      `SELECT body FROM notifications WHERE user_id = $1 AND body LIKE '%Notification check%'`,
      [res.body.assignee_id]
    );
    assert.equal(rows.length, 1);
  });

  test('live updates reject connections without a valid token', async () => {
    const res = await request(app).get('/api/events').query({ token: 'bad' });
    assert.equal(res.status, 401);
  });

  test('analytics returns 30 days of trend data', async () => {
    const res = await request(app).get('/api/admin/trends').set(as(acmeAdmin));
    assert.equal(res.status, 200);
    assert.equal(res.body.daily.length, 30);
    assert.equal(res.body.csat.length, 5);
  });
});

describe('Ownership checks on every endpoint that takes an id', () => {
  // Another company's admin must get 404 (not 403) so they cannot even learn that the record exists
  let acmeTicketId, acmeAssetId, acmeIncidentId, acmeUserId;

  before(async () => {
    const t = await request(app).post('/api/tickets').set(as(acmeEmployee)).send({ title: 'Ownership check ticket', category_id: vpnCategoryId });
    acmeTicketId = t.body.id;
    [{ id: acmeAssetId }] = await query(`SELECT id FROM assets WHERE tag = 'ACME-LT-001'`);
    const inc = await request(app).post('/api/incidents').set(as(acmeAdmin)).send({ title: 'Ownership check incident' });
    acmeIncidentId = inc.body.id;
    [{ id: acmeUserId }] = await query(`SELECT id FROM users WHERE email = 'emp1@acme.com'`);
  });

  test('GET /api/assets/:id from another company returns 404', async () => {
    const res = await request(app).get(`/api/assets/${acmeAssetId}`).set(as(globexAdmin));
    assert.equal(res.status, 404);
  });

  test('PATCH /api/assets/:id from another company returns 404 and changes nothing', async () => {
    const res = await request(app).patch(`/api/assets/${acmeAssetId}`).set(as(globexAdmin)).send({ status: 'retired' });
    assert.equal(res.status, 404);
    const [row] = await query('SELECT status FROM assets WHERE id = $1', [acmeAssetId]);
    assert.notEqual(row.status, 'retired');
  });

  test('GET /api/incidents/:id from another company returns 404', async () => {
    const res = await request(app).get(`/api/incidents/${acmeIncidentId}`).set(as(globexAdmin));
    assert.equal(res.status, 404);
  });

  test('POST /api/incidents/:id/resolve from another company returns 404', async () => {
    const res = await request(app).post(`/api/incidents/${acmeIncidentId}/resolve`).set(as(globexAdmin)).send({});
    assert.equal(res.status, 404);
  });

  test('PATCH /api/admin/users/:id from another company returns 404 and changes nothing', async () => {
    const res = await request(app).patch(`/api/admin/users/${acmeUserId}`).set(as(globexAdmin)).send({ role: 'admin' });
    assert.equal(res.status, 404);
    const [row] = await query('SELECT role FROM users WHERE id = $1', [acmeUserId]);
    assert.equal(row.role, 'employee');
  });

  test('POST /api/tickets/:id/comments from another company returns 404', async () => {
    const res = await request(app).post(`/api/tickets/${acmeTicketId}/comments`).set(as(globexAdmin)).send({ body: 'hello' });
    assert.equal(res.status, 404);
  });

  test('POST /api/tickets/:id/feedback by someone who is not the requester is refused', async () => {
    const res = await request(app).post(`/api/tickets/${acmeTicketId}/feedback`).set(as(acmeEmployee2)).send({ rating: 1 });
    assert.equal(res.status, 404);
  });
});
