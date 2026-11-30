import jwt from 'jsonwebtoken';

const SECRET = () => process.env.JWT_SECRET || 'dev-secret-change-me';

/** Create a signed JWT carrying the user's identity, organization and role. */
export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      org_id: user.org_id,
      role: user.role,
      team_id: user.team_id,
      name: user.name,
      email: user.email,
    },
    SECRET(),
    { expiresIn: '8h' }
  );
}

/**
 * Require a valid "Authorization: Bearer <token>" header.
 * Sets req.user = { id, org_id, role, team_id, name, email }.
 * Every route below this uses req.user.org_id to keep tenants isolated.
 */
export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Login required' });
  try {
    req.user = jwt.verify(token, SECRET());
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
}

/** Role-based access control: allow only the listed roles. */
export function requireRole(...roles) {
  return (req, res, next) =>
    roles.includes(req.user.role)
      ? next()
      : res.status(403).json({ error: 'You do not have permission to do this' });
}
