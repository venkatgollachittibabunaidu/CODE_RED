import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { isStaff } from '../services/tickets.js';
import { logAudit } from '../services/audit.js';

// IT asset inventory: who has which device, and its support history
const router = Router();

const TYPES = ['laptop', 'desktop', 'monitor', 'phone', 'software', 'other'];
const STATUSES = ['in_use', 'in_stock', 'repair', 'retired'];

const ASSET_SELECT = `
  SELECT s.*, u.name AS assigned_name,
         (SELECT COUNT(*)::int FROM tickets t WHERE t.asset_id = s.id) AS ticket_count
  FROM assets s LEFT JOIN users u ON u.id = s.assigned_to`;

/** GET /api/assets?q=macbook - IT staff see every asset; employees see the devices assigned to them. */
router.get('/', async (req, res) => {
  const params = [req.user.org_id];
  let where = 's.org_id = $1';
  if (!isStaff(req.user)) {
    params.push(req.user.id);
    where += ` AND s.assigned_to = $${params.length}`;
  }
  if (req.query.q) {
    params.push(`%${req.query.q}%`);
    where += ` AND (s.tag ILIKE $${params.length} OR s.name ILIKE $${params.length} OR u.name ILIKE $${params.length})`;
  }
  res.json(await query(`${ASSET_SELECT} WHERE ${where} ORDER BY s.tag`, params));
});

/** GET /api/assets/:id - one asset with its ticket history. */
router.get('/:id', async (req, res) => {
  const [asset] = await query(`${ASSET_SELECT} WHERE s.id = $1 AND s.org_id = $2`, [req.params.id, req.user.org_id]);
  if (!asset || (!isStaff(req.user) && asset.assigned_to !== req.user.id)) return res.status(404).json({ error: 'Asset not found' });
  const tickets = await query(
    'SELECT id, title, status, priority, created_at FROM tickets WHERE asset_id = $1 AND org_id = $2 ORDER BY created_at DESC',
    [asset.id, req.user.org_id]
  );
  res.json({ ...asset, tickets });
});

/** Check that an assignee belongs to the same organization. */
async function validAssignee(userId, orgId) {
  if (userId === null || userId === undefined || userId === '') return true;
  const [u] = await query('SELECT id FROM users WHERE id = $1 AND org_id = $2', [userId, orgId]);
  return Boolean(u);
}

/** POST /api/assets - admins register a device. */
router.post('/', requireRole('admin'), async (req, res) => {
  const { tag, name, type, serial = null, assigned_to = null } = req.body;
  if (!tag || !name) return res.status(400).json({ error: 'Tag and name are required' });
  if (!TYPES.includes(type)) return res.status(400).json({ error: 'Invalid type' });
  if (!(await validAssignee(assigned_to, req.user.org_id))) return res.status(400).json({ error: 'Invalid user' });
  try {
    const [asset] = await query(
      `INSERT INTO assets (org_id, tag, name, type, serial, status, assigned_to)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [req.user.org_id, tag, name, type, serial, assigned_to ? 'in_use' : 'in_stock', assigned_to || null]
    );
    await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'asset.created', details: { tag } });
    res.status(201).json(asset);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'That asset tag already exists' });
    throw err;
  }
});

/** PATCH /api/assets/:id - admins reassign a device or change its status. */
router.patch('/:id', requireRole('admin'), async (req, res) => {
  const [asset] = await query('SELECT * FROM assets WHERE id = $1 AND org_id = $2', [req.params.id, req.user.org_id]);
  if (!asset) return res.status(404).json({ error: 'Asset not found' });

  const status = req.body.status ?? asset.status;
  const assignedTo = req.body.assigned_to === undefined ? asset.assigned_to : req.body.assigned_to || null;
  if (!STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid status' });
  if (!(await validAssignee(assignedTo, req.user.org_id))) return res.status(400).json({ error: 'Invalid user' });

  const [updated] = await query('UPDATE assets SET status = $1, assigned_to = $2 WHERE id = $3 RETURNING *', [status, assignedTo, asset.id]);
  await logAudit({ orgId: req.user.org_id, userId: req.user.id, action: 'asset.updated', details: { tag: asset.tag, status, assigned_to: assignedTo } });
  res.json(updated);
});

export default router;
