# IT Helpdesk & SLA Platform

**CMPE 272 – Enterprise Software Platforms · Team Code Red**

A multi-tenant IT helpdesk that organizations use for internal support. Many companies share one
platform with fully isolated data. Employees raise tickets; the platform routes each ticket to the
right team, assigns an agent, tracks it against SLA deadlines, and escalates it when a deadline is missed.

**Live demo:** https://servicedesk-7al9.onrender.com · **API docs:** https://servicedesk-7al9.onrender.com/api/docs

## Features

**Core**
- **Multi-tenancy** – every table carries `org_id`; every query is scoped to the user's organization
- **Role-based access control** – Employee, Agent, Team Lead, Admin
- **Ticket lifecycle** – Open → In Progress → Waiting → Resolved → Closed, with comments
- **Auto-assignment** – category picks the team; round-robin picks the agent
- **SLA management** – response and resolution deadlines per priority, configurable per organization
- **Automatic escalation** – a background job (every minute) escalates overdue tickets
- **Audit trail** – every login, change, comment and escalation is recorded

**Experience**
- **Modern UI** – sidebar layout, light and dark themes, polished login page
- **Real-time** – live notifications (bell + pop-up toasts) and lists, board, banner and dashboard that update instantly (Server-Sent Events)
- **Kanban board** – agents drag tickets between Open / In progress / Waiting / Resolved
- **Global search** – Ctrl/Cmd + K searches tickets, devices and help articles
- **Smart triage (machine learning)** – a Naive Bayes model trained on each company's past tickets suggests
  the category (with confidence), urgency words raise the priority, and similar open tickets are flagged
  as possible duplicates or the start of a major incident
- **Analytics** – 30-day created-vs-resolved trend, SLA met by priority, tickets by category, satisfaction
  distribution, agent performance and top recurring issues (seeded with 30 days of realistic history)

**Service management (ITSM) modules**
- **Service catalog + approval workflow** – employees request standard services (laptop, software license);
  items that need approval go to the employee's manager, and approval routes the request to IT and starts its SLA
- **Major incident management** – declare an outage, show a banner to all employees, link related tickets,
  and resolve them all at once (requesters are notified)
- **IT asset management** – device inventory per company, assigned devices, devices linked to tickets, support history
- **Customer satisfaction (CSAT)** – requesters rate resolved tickets 1–5; averages per organization and per agent
- **Internal notes and canned responses** – private IT-only notes and one-click saved replies for agents
- **User management** – admins change roles, teams and managers, and bulk-onboard users from CSV
- **Auto-close** – resolved tickets close automatically after the organization's configured number of days
- **CSV export** of all tickets for reporting

**Integrations and extras**
- **Google Sign-In (SSO)** with just-in-time user provisioning by email domain
- **Slack alerts** for P1 tickets and SLA breaches (Incoming Webhook)
- **Email notifications** for assignments, status changes, comments and escalations (Gmail SMTP)
- **Knowledge-base suggestions** while an employee types a ticket title
- **Admin dashboard** – SLA compliance %, average resolution time, CSAT, agent performance, open tickets per team, live audit feed
- **Swagger API docs** at `/api/docs`, **Docker Compose** setup, **automated API tests**

## Architecture

```
React (Vite, Recharts) ──/api──▶ Express REST API ──▶ PostgreSQL
      ▲                   │   ├─ JWT auth + RBAC middleware
      └── live events ────┤   ├─ Server-Sent Events (notifications, live refresh)
                          │   ├─ Naive Bayes triage model (trained per tenant)
                          │   ├─ Tenant-scoped queries (org_id)
                          │   └─ SLA job (node-cron, every minute)
                          ├──▶ Slack Incoming Webhook
                          ├──▶ Gmail SMTP (nodemailer)
                          └──▶ Google Identity (ID-token verification)
```

| Folder | Contents |
| --- | --- |
| `backend/db` | `schema.sql` (tables), `seed.sql` (demo data: Acme Corp and Globex Inc) |
| `backend/src/routes` | REST endpoints: auth, tickets, service requests, assets, incidents, reference data, admin |
| `backend/src/services` | ticket creation and routing, assignment, SLA + escalation + auto-close, audit, notifications |
| `backend/tests` | API tests (Node test runner + Supertest) |
| `frontend/src/pages` | Login, tickets, report issue, ticket detail, service catalog, approvals, assets, incidents, dashboard, users |

## Setup (macOS)

**1. Install tools** (needs [Homebrew](https://brew.sh)):
```bash
brew install node postgresql@16
echo 'export PATH="$(brew --prefix postgresql@16)/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
brew services start postgresql@16
```

**2. Database**
```bash
createdb helpdesk
createdb helpdesk_test
cd backend
npm run db:reset          # creates tables + demo data
```

**3. Backend** (terminal 1)
```bash
cd backend
cp .env.example .env
npm install
npm run dev               # http://localhost:4000  (docs: /api/docs)
```

**4. Frontend** (terminal 2)
```bash
cd frontend
cp .env.example .env
npm install
npm run dev               # http://localhost:5173
```

Open http://localhost:5173 and click any demo account.

**Alternative:** `docker compose up --build` runs PostgreSQL and the API in Docker (skip steps 1–3).

## Run the tests
```bash
cd backend
npm test
```
The tests use the separate `helpdesk_test` database and reset it first. They cover login and access
control, ticket creation, auto-assignment and round-robin, comments and first response, audit trail,
knowledge-base search, tenant isolation, SLA escalation, the approval workflow, internal notes, CSAT,
assets, major incidents, user import, CSV export, ML triage, search, notifications, analytics and
ownership checks on every endpoint that takes an id (53 tests).

![53 API tests passing in GitHub Actions](docs/tests-passing.png)

### Continuous integration and security
Every push and pull request runs `.github/workflows/ci.yml` on GitHub Actions:
- **test** – starts PostgreSQL 16 and runs the full API test suite.
- **security** – `npm audit` for backend and frontend plus a Trivy scan; the build fails on any critical vulnerability.
- The workflow has read-only permissions and uses no cloud keys.

Dependabot (`.github/dependabot.yml`) checks npm and GitHub Actions dependencies weekly.

## Optional integrations

All are off by default; the app logs `[skipped]` instead. Fill them in `backend/.env`.

| Integration | Setup |
| --- | --- |
| Slack | Create a free workspace → api.slack.com/apps → Create App → Incoming Webhooks → On → Add to a channel → copy the URL into `SLACK_WEBHOOK_URL` |
| Email | Gmail with 2-Step Verification → Google Account → App passwords → put the address in `SMTP_USER`, the 16-character password in `SMTP_PASS`, and your inbox in `EMAIL_REDIRECT_TO` |
| Google Sign-In | console.cloud.google.com → APIs & Services → Credentials → OAuth client ID (Web application) → Authorized JavaScript origin `http://localhost:5173` → copy the Client ID into `GOOGLE_CLIENT_ID` (backend) and `VITE_GOOGLE_CLIENT_ID` (frontend). Add your Gmail as a test user on the OAuth consent screen, then link it to a company: `psql helpdesk -c "INSERT INTO users (org_id,email,name,role) VALUES (1,'you@gmail.com','Your Name','admin')"` |

## Deploy to Render (free)

The backend serves the built React app, so the whole platform is one web service plus one database.

1. Push this repository to GitHub.
2. On [render.com](https://render.com): **New → Blueprint**, connect GitHub, pick this repo. `render.yaml` creates
   the PostgreSQL database and the web service.
3. When asked, paste `SLACK_WEBHOOK_URL` and the Google Client ID (both optional – leave blank to skip).
4. Wait for the first build (about 5 minutes). On first start the app creates its tables and demo data (`INIT_DB=true`).
5. Open the `https://servicedesk-….onrender.com` link. For Google Sign-In, add that URL to the OAuth client's
   **Authorized JavaScript origins**.

Every `git push` to the main branch redeploys automatically. Free-tier notes: the service sleeps after
15 idle minutes (first visit takes about a minute), the free database expires after 30 days, and outgoing
SMTP email is blocked on free instances (Slack and in-app notifications still work).

To reset the hosted database from your laptop: copy the database's **External URL** from Render, then
```bash
cd backend
DATABASE_URL="<external url>" DATABASE_SSL=true npm run db:reset:node
```

## Demo script (about 10 minutes)

Tip: open two browser windows side by side (e.g. an employee and an agent) to show live updates.

1. **Tenant isolation** – log in as *Alice Admin (Acme)* and *Gary Admin (Globex)*: each sees only their own company.
2. **SLA setup** – as Alice, open Dashboard and set P1 "Respond within" to 1 minute.
3. **Report an issue + smart triage** – as *Eddie Employee*, type "VPN keeps disconnecting, everyone is blocked": the ML panel fills in the category (with confidence) and priority, shows similar open tickets and help articles. Pick his MacBook, submit.
4. **Auto-assignment** – the ticket goes to Network, gets an agent and SLA countdowns. Slack gets a P1 alert.
5. **Escalation** – wait a minute (or click "Run SLA check now"): the ticket turns red, Slack and the team lead are alerted.
6. **Service request + approval** – as Eddie, open Service catalog → New laptop. Log in as *Mona Manager*: Approvals shows it; approve it. It is routed to Hardware with an SLA.
7. **Major incident** – as Alice, open Incidents and declare "VPN outage": every employee sees the banner. Link Eddie's ticket to it, then click "Resolve all".
8. **Agent tools + live updates** – as *Arjun Agent*, open the Board and drag Eddie's ticket to In progress: Eddie's window updates instantly and he gets a notification. Add an internal note (Eddie can't see it) and a canned response. Press Ctrl/Cmd + K to search.
9. **CSAT** – as Eddie, rate the resolved ticket 5 stars.
10. **Assets, users, analytics** – Assets shows device history; Users imports staff from CSV; Analytics shows trends, SLA by priority, satisfaction, agent performance and top issues; toggle dark mode; export the CSV.

## Demo accounts

| Company | Name | Email | Role |
| --- | --- | --- | --- |
| Acme Corp | Alice Admin | admin@acme.com | Admin |
| Acme Corp | Nina NetLead | lead.net@acme.com | Team Lead (Network) |
| Acme Corp | Arjun Agent / Maya Agent | agent1@acme.com / agent2@acme.com | Agents (Network) |
| Acme Corp | Hank Hardware / Sara Software | hw@acme.com / sw@acme.com | Agents (Hardware / Software) |
| Acme Corp | Mona Manager | manager@acme.com | Employee, manager of Eddie and Priya (approves requests) |
| Acme Corp | Eddie Employee / Priya Employee | emp1@acme.com / emp2@acme.com | Employees |
| Globex Inc | Gary Admin | admin@globex.com | Admin |
| Globex Inc | Gina Agent | agent@globex.com | Agent |
| Globex Inc | Oscar Employee | emp@globex.com | Employee |
