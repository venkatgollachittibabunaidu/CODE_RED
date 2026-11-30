import { Router } from 'express';
import { query } from '../db.js';
import { requireRole } from '../middleware/auth.js';
import { createTicket, TICKET_SELECT } from '../services/tickets.js';

// Service catalog + approval workflow
const router = Router();

/** GET /api/catalog - standard services employees can request. */
router.get('/catalog', async (req, res) => {
  res.json(
    await query(
      `SELECT ci.id, ci.name, ci.description, ci.priority, ci.requires_approval, c.name AS category, t.name AS team
       FROM catalog_items ci JOIN categories c ON c.id = ci.category_id JOIN teams t ON t.id = c.team_id
       WHERE ci.org_id = $1 ORDER BY ci.name`,
      [req.user.org_id]
    )
  );
});

/** POST /api/catalog - admins add a catalog item. */
router.post('/catalog', requireRole('admin'), async (req, res) => {
  const { name, description = '', category_id, priority = 'P3', requires_approval = true } = req.body;
  if (!name) return res.status(400).json({ error: 'Name is required' });
  const [category] = await query('SELECT id FROM categories WHERE id = $1 AND org_id = $2', [category_id, req.user.org_id]);
  if (!category) return res.status(400).json({ error: 'Invalid category' });
  const [item] = await query(
    `INSERT INTO catalog_items (org_id, name, description, category_id, priority, requires_approval)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [req.user.org_id, name, description, category.id, priority, Boolean(requires_approval)]
  );
  res.status(201).json(item);
});

/**
 * POST /api/requests - request a catalog item.
 * Items that need approval go to the requester's manager first; others go straight to IT.
 */
router.post('/requests', async (req, res) => {
  const user = req.user;
  const [item] = await query('SELECT * FROM catalog_items WHERE id = $1 AND org_id = $2', [req.body.catalog_item_id, user.org_id]);
  if (!item) return res.status(400).json({ error: 'Invalid catalog item' });

  let approverId = null;
  if (item.requires_approval) {
    const [me] = await query('SELECT manager_id FROM users WHERE id = $1', [user.id]);
    approverId = me.manager_id; // no manager on file -> nobody to ask, so it goes straight to IT
  }
  const ticket = await createTicket(user, {
    type: 'request',
    title: item.name,
    description: req.body.details || '',
    categoryId: item.category_id,
    priority: item.priority,
    catalogItemId: item.id,
    approverId,
  });
  res.status(201).json(ticket);
});

/** GET /api/approvals - requests waiting for the current user's decision. */
router.get('/approvals', async (req, res) => {
  res.json(
    await query(
      `${TICKET_SELECT} WHERE t.org_id = $1 AND t.approver_id = $2 AND t.approval_status = 'pending' ORDER BY t.created_at`,
      [req.user.org_id, req.user.id]
    )
  );
});

export default router;
