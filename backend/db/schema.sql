-- IT Helpdesk & SLA Platform — database schema (PostgreSQL)
-- Every business table carries org_id so each company's data stays separate (multi-tenancy).

DROP TABLE IF EXISTS notifications, audit_log, comments, tickets, incidents, assets, catalog_items, canned_responses,
  kb_articles, sla_policies, categories, users, teams, organizations CASCADE;

CREATE TABLE organizations (
  id               SERIAL PRIMARY KEY,
  name             TEXT NOT NULL,
  domain           TEXT NOT NULL UNIQUE,      -- e.g. acme.com (places Google sign-ins in the right org)
  auto_close_days  INT NOT NULL DEFAULT 3,    -- resolved tickets close automatically after this many days
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE teams (
  id      SERIAL PRIMARY KEY,
  org_id  INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name    TEXT NOT NULL,
  UNIQUE (org_id, name)
);

CREATE TABLE users (
  id          SERIAL PRIMARY KEY,
  org_id      INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email       TEXT NOT NULL UNIQUE,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL CHECK (role IN ('employee', 'agent', 'team_lead', 'admin')),
  team_id     INT REFERENCES teams(id) ON DELETE SET NULL,   -- agents and team leads belong to a team
  manager_id  INT REFERENCES users(id) ON DELETE SET NULL,   -- approves this user's service requests
  title       TEXT,                                            -- job title, e.g. Marketing Analyst
  demo_account BOOLEAN NOT NULL DEFAULT false,                 -- shown as a one-click login on the login page
  last_assigned_at TIMESTAMPTZ,                                -- used for round-robin assignment
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categories (
  id       SERIAL PRIMARY KEY,
  org_id   INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name     TEXT NOT NULL,
  team_id  INT NOT NULL REFERENCES teams(id),                 -- category decides which team gets the ticket
  UNIQUE (org_id, name)
);

CREATE TABLE sla_policies (
  org_id              INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  priority            TEXT NOT NULL CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
  response_minutes    INT NOT NULL,
  resolution_minutes  INT NOT NULL,
  PRIMARY KEY (org_id, priority)
);

-- Service catalog: standard things employees can request (new laptop, software access...)
CREATE TABLE catalog_items (
  id                 SERIAL PRIMARY KEY,
  org_id             INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  category_id        INT NOT NULL REFERENCES categories(id),
  priority           TEXT NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
  requires_approval  BOOLEAN NOT NULL DEFAULT true          -- manager must approve before IT works on it
);

-- IT asset inventory (a small CMDB)
CREATE TABLE assets (
  id           SERIAL PRIMARY KEY,
  org_id       INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  tag          TEXT NOT NULL,                               -- asset tag, e.g. ACME-LT-001
  name         TEXT NOT NULL,                               -- e.g. MacBook Pro 14"
  type         TEXT NOT NULL CHECK (type IN ('laptop', 'desktop', 'monitor', 'phone', 'software', 'other')),
  serial       TEXT,
  status       TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_use', 'in_stock', 'repair', 'retired')),
  assigned_to  INT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (org_id, tag)
);

-- Major incidents: one outage, many tickets. Shown as a banner to every employee.
CREATE TABLE incidents (
  id           SERIAL PRIMARY KEY,
  org_id       INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title        TEXT NOT NULL,
  message      TEXT NOT NULL DEFAULT '',
  severity     TEXT NOT NULL DEFAULT 'major' CHECK (severity IN ('minor', 'major', 'critical')),
  status       TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'resolved')),
  created_by   INT REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at  TIMESTAMPTZ
);

CREATE TABLE tickets (
  id                 SERIAL PRIMARY KEY,
  org_id             INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  type               TEXT NOT NULL DEFAULT 'incident' CHECK (type IN ('incident', 'request')),
  title              TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  category_id        INT REFERENCES categories(id),
  catalog_item_id    INT REFERENCES catalog_items(id),
  asset_id           INT REFERENCES assets(id) ON DELETE SET NULL,
  incident_id        INT REFERENCES incidents(id) ON DELETE SET NULL,
  priority           TEXT NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
  status             TEXT NOT NULL DEFAULT 'open'
                     CHECK (status IN ('pending_approval', 'open', 'in_progress', 'waiting', 'resolved', 'closed', 'rejected')),
  requester_id       INT NOT NULL REFERENCES users(id),
  team_id            INT REFERENCES teams(id),
  assignee_id        INT REFERENCES users(id),
  approver_id        INT REFERENCES users(id),
  approval_status    TEXT CHECK (approval_status IN ('pending', 'approved', 'rejected')),
  approved_at        TIMESTAMPTZ,
  response_due_at    TIMESTAMPTZ,
  resolution_due_at  TIMESTAMPTZ,
  first_response_at  TIMESTAMPTZ,
  resolved_at        TIMESTAMPTZ,
  escalated          BOOLEAN NOT NULL DEFAULT false,
  csat_rating        INT CHECK (csat_rating BETWEEN 1 AND 5),   -- customer satisfaction after resolution
  csat_comment       TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tickets_org_status ON tickets (org_id, status);

CREATE TABLE comments (
  id         SERIAL PRIMARY KEY,
  org_id     INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ticket_id  INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
  author_id  INT NOT NULL REFERENCES users(id),
  body       TEXT NOT NULL,
  internal   BOOLEAN NOT NULL DEFAULT false,               -- internal notes are visible to IT staff only
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Saved replies agents can insert with one click
CREATE TABLE canned_responses (
  id      SERIAL PRIMARY KEY,
  org_id  INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title   TEXT NOT NULL,
  body    TEXT NOT NULL
);

CREATE TABLE kb_articles (
  id         SERIAL PRIMARY KEY,
  org_id     INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_log (
  id         SERIAL PRIMARY KEY,
  org_id     INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    INT REFERENCES users(id),                -- NULL = done by the system (e.g. SLA escalation job)
  ticket_id  INT REFERENCES tickets(id) ON DELETE CASCADE,
  action     TEXT NOT NULL,                           -- e.g. ticket.created, ticket.assigned, ticket.escalated
  details    JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_org_ticket ON audit_log (org_id, ticket_id);

-- In-app notifications (also pushed live to the browser over Server-Sent Events)
CREATE TABLE notifications (
  id         SERIAL PRIMARY KEY,
  org_id     INT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  link       TEXT,                                    -- e.g. /tickets/42
  read       BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications (user_id, read, created_at DESC);
