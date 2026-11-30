import { Router } from 'express';
import { OAuth2Client } from 'google-auth-library';
import { query } from '../db.js';
import { signToken, requireAuth } from '../middleware/auth.js';
import { logAudit } from '../services/audit.js';

const router = Router();
const devLoginEnabled = () => process.env.DEV_LOGIN !== 'false';

const USER_FIELDS = `u.id, u.org_id, u.email, u.name, u.role, u.team_id, o.name AS org_name`;

async function findUserByEmail(email) {
  const [user] = await query(
    `SELECT ${USER_FIELDS} FROM users u JOIN organizations o ON o.id = u.org_id WHERE lower(u.email) = lower($1)`,
    [email]
  );
  return user;
}

function loginResponse(user) {
  return { token: signToken(user), user };
}

/** Demo accounts for the login screen (only when DEV_LOGIN is on). */
router.get('/demo-users', async (req, res) => {
  if (!devLoginEnabled()) return res.json([]);
  const users = await query(
    `SELECT ${USER_FIELDS}, u.title FROM users u JOIN organizations o ON o.id = u.org_id
     WHERE u.demo_account ORDER BY u.org_id, u.id`
  );
  res.json(users);
});

/** Dev login by email - for local development and the demo. Disable with DEV_LOGIN=false. */
router.post('/login', async (req, res) => {
  if (!devLoginEnabled()) return res.status(403).json({ error: 'Dev login is disabled' });
  const user = await findUserByEmail(req.body.email || '');
  if (!user) return res.status(401).json({ error: 'Unknown user' });
  await logAudit({ orgId: user.org_id, userId: user.id, action: 'user.login', details: { method: 'dev' } });
  res.json(loginResponse(user));
});

/**
 * Google Sign-In (SSO). The frontend sends the Google ID token ("credential").
 * We verify it with Google, then:
 *  - existing user  -> log them in
 *  - new user whose email domain matches an organization -> create them as an employee
 *    (just-in-time provisioning, like real enterprise SSO)
 */
router.post('/google', async (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) return res.status(501).json({ error: 'Google Sign-In is not configured' });
  try {
    const ticket = await new OAuth2Client(clientId).verifyIdToken({
      idToken: req.body.credential,
      audience: clientId,
    });
    const { email, name, email_verified } = ticket.getPayload();
    if (!email_verified) return res.status(401).json({ error: 'Google email not verified' });

    let user = await findUserByEmail(email);
    if (!user) {
      const domain = email.split('@')[1];
      const [org] = await query('SELECT id FROM organizations WHERE domain = $1', [domain]);
      if (!org) return res.status(403).json({ error: `No organization is registered for ${domain}` });
      await query(`INSERT INTO users (org_id, email, name, role) VALUES ($1, $2, $3, 'employee')`, [
        org.id,
        email,
        name || email,
      ]);
      user = await findUserByEmail(email);
    }
    await logAudit({ orgId: user.org_id, userId: user.id, action: 'user.login', details: { method: 'google' } });
    res.json(loginResponse(user));
  } catch (err) {
    res.status(401).json({ error: 'Google sign-in failed', detail: err.message });
  }
});

/** Current logged-in user. */
router.get('/me', requireAuth, async (req, res) => {
  const user = await findUserByEmail(req.user.email);
  res.json(user);
});

export default router;
