import express from 'express';
import cors from 'cors';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import swaggerUi from 'swagger-ui-express';
import { query } from './db.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import ticketRoutes from './routes/tickets.js';
import metaRoutes from './routes/meta.js';
import adminRoutes from './routes/admin.js';
import requestRoutes from './routes/requests.js';
import assetRoutes from './routes/assets.js';
import incidentRoutes from './routes/incidents.js';
import insightRoutes, { eventsHandler } from './routes/insights.js';

// In production the backend also serves the built React app (frontend/dist), so there is one URL
const frontendDist = fileURLToPath(new URL('../../frontend/dist', import.meta.url));

const openapi = JSON.parse(readFileSync(new URL('./openapi.json', import.meta.url), 'utf8'));

/** Build the Express app (kept separate from index.js so tests can import it). */
export function createApp() {
  const app = express();
  app.use(cors({ origin: process.env.FRONTEND_URL || 'http://localhost:5173' }));
  app.use(express.json());

  // Interactive API documentation
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openapi));

  app.get('/api/health', async (req, res) => {
    const [row] = await query('SELECT COUNT(*)::int AS orgs FROM organizations');
    res.json({ status: 'ok', database: 'connected', organizations: row.orgs });
  });

  app.use('/api/auth', authRoutes);
  app.get('/api/events', eventsHandler); // live updates (authenticates with ?token=)

  // Everything below requires login
  app.use('/api', requireAuth);
  app.use('/api/tickets', ticketRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api/incidents', incidentRoutes);
  app.use('/api', requestRoutes);
  app.use('/api', insightRoutes);
  app.use('/api', metaRoutes);

  // Serve the website; any non-API page (e.g. /tickets/5) returns index.html so React can route it
  if (existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(`${frontendDist}/index.html`);
      next();
    });
  }

  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // Central error handler (Express 5 forwards errors from async routes here)
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong', detail: err.message });
  });

  return app;
}
