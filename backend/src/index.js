import 'dotenv/config';
import { createApp } from './app.js';
import { startSlaJob } from './services/sla.js';
import { initDatabaseIfEmpty } from './initDb.js';

const port = process.env.PORT || 4000;

// On first deploy the hosted database is empty: create tables + demo data automatically
if (process.env.INIT_DB === 'true') {
  await initDatabaseIfEmpty();
}

createApp().listen(port, () => {
  console.log(`Helpdesk API running on http://localhost:${port}`);
  console.log(`API docs:            http://localhost:${port}/api/docs`);
});

startSlaJob();
