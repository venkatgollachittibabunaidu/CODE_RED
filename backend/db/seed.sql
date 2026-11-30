-- Demo data: two companies, so we can show their data never mixes.

INSERT INTO organizations (id, name, domain) VALUES
  (1, 'Acme Corp',  'acme.com'),
  (2, 'Globex Inc', 'globex.com');

INSERT INTO teams (id, org_id, name) VALUES
  (1, 1, 'Network'), (2, 1, 'Hardware'), (3, 1, 'Software & Access'),
  (4, 2, 'IT Support');

INSERT INTO users (id, org_id, email, name, role, team_id, manager_id) VALUES
  -- Acme
  (1,  1, 'admin@acme.com',    'Alice Admin',     'admin',     NULL, NULL),
  (2,  1, 'lead.net@acme.com', 'Nina NetLead',    'team_lead', 1,    NULL),
  (3,  1, 'agent1@acme.com',   'Arjun Agent',     'agent',     1,    NULL),
  (4,  1, 'agent2@acme.com',   'Maya Agent',      'agent',     1,    NULL),
  (5,  1, 'hw@acme.com',       'Hank Hardware',   'agent',     2,    NULL),
  (6,  1, 'sw@acme.com',       'Sara Software',   'agent',     3,    NULL),
  (7,  1, 'manager@acme.com',  'Mona Manager',    'employee',  NULL, NULL),
  (8,  1, 'emp1@acme.com',     'Eddie Employee',  'employee',  NULL, 7),
  (9,  1, 'emp2@acme.com',     'Priya Employee',  'employee',  NULL, 7),
  -- Globex
  (10, 2, 'admin@globex.com',  'Gary Admin',      'admin',     NULL, NULL),
  (11, 2, 'agent@globex.com',  'Gina Agent',      'agent',     4,    NULL),
  (12, 2, 'emp@globex.com',    'Oscar Employee',  'employee',  NULL, 10);

INSERT INTO categories (id, org_id, name, team_id) VALUES
  (1, 1, 'VPN / Network', 1), (2, 1, 'Laptop / Hardware', 2), (3, 1, 'Software / Access', 3),
  (4, 2, 'General IT', 4);

INSERT INTO sla_policies (org_id, priority, response_minutes, resolution_minutes) VALUES
  (1, 'P1', 60, 240), (1, 'P2', 240, 1440), (1, 'P3', 480, 4320), (1, 'P4', 1440, 10080),
  (2, 'P1', 30, 240), (2, 'P2', 120, 1440), (2, 'P3', 480, 4320), (2, 'P4', 1440, 10080);

INSERT INTO catalog_items (org_id, name, description, category_id, priority, requires_approval) VALUES
  (1, 'New laptop',            'Request a new or replacement laptop.',                 2, 'P3', true),
  (1, 'Software license',      'Request access to a paid application (e.g. Figma).',  3, 'P3', true),
  (1, 'VPN access',            'Get VPN access for remote work.',                      1, 'P3', false),
  (1, 'Password reset',        'Reset a locked account password.',                     3, 'P2', false),
  (2, 'New equipment',         'Request any new IT equipment.',                        4, 'P3', true);

INSERT INTO assets (org_id, tag, name, type, serial, status, assigned_to) VALUES
  (1, 'ACME-LT-001', 'MacBook Pro 14"',     'laptop',   'C02XK1', 'in_use',   8),
  (1, 'ACME-MN-001', 'Dell 27" Monitor',     'monitor',  'DL2701', 'in_use',   8),
  (1, 'ACME-LT-002', 'ThinkPad X1 Carbon',   'laptop',   'PF3K92', 'in_use',   9),
  (1, 'ACME-PH-001', 'iPhone 15',            'phone',    'F2LXQ8', 'in_use',   7),
  (1, 'ACME-LT-003', 'MacBook Air 13"',      'laptop',   'C02ZP4', 'in_stock', NULL),
  (2, 'GLX-LT-001',  'Dell Latitude 7440',   'laptop',   'GX7440', 'in_use',   12);

INSERT INTO canned_responses (org_id, title, body) VALUES
  (1, 'Looking into it',      'Thanks for reporting this. I am looking into it now and will update you shortly.'),
  (1, 'Need more details',    'Could you share a screenshot of the error and the time it happened?'),
  (1, 'Try restarting',       'Please restart your device and let me know if the problem continues.'),
  (1, 'Resolved - confirm',   'This should now be fixed. Please confirm it works for you.'),
  (2, 'Looking into it',      'Thanks, we are on it.');

INSERT INTO kb_articles (org_id, title, body) VALUES
  (1, 'How to reset your VPN connection', 'Quit the VPN client, wait 10 seconds, reopen it and sign in again.'),
  (1, 'Requesting software access', 'Use the Service Catalog and choose Software license. Your manager approves it.'),
  (1, 'Laptop will not charge', 'Try another outlet and cable. If it still fails, open a Hardware ticket.'),
  (1, 'Printer is offline', 'Turn the printer off and on, then remove and re-add it in System Settings.'),
  (2, 'Resetting your Globex password', 'Use the self-service portal or ask IT Support.');

-- Accounts shown as one-click logins on the login page
UPDATE users SET demo_account = true;
UPDATE users SET title = 'IT Director' WHERE email = 'admin@acme.com';
UPDATE users SET title = 'Network Team Lead' WHERE email = 'lead.net@acme.com';
UPDATE users SET title = 'Sales Manager' WHERE email = 'manager@acme.com';
UPDATE users SET title = 'Account Executive' WHERE email = 'emp1@acme.com';
UPDATE users SET title = 'Marketing Analyst' WHERE email = 'emp2@acme.com';

-- Keep id sequences ahead of the ids inserted above
SELECT setval('organizations_id_seq', (SELECT MAX(id) FROM organizations));
SELECT setval('teams_id_seq', (SELECT MAX(id) FROM teams));
SELECT setval('users_id_seq', (SELECT MAX(id) FROM users));
SELECT setval('categories_id_seq', (SELECT MAX(id) FROM categories));

-- More Acme employees so the company feels real (not shown on the login page)
INSERT INTO users (org_id, email, name, role, title, manager_id)
SELECT 1, lower(replace(x.n, ' ', '.')) || '@acme.com', x.n, 'employee', x.t, 7
FROM unnest(
  ARRAY['Liam Chen', 'Sofia Garcia', 'Noah Patel', 'Emma Johnson', 'Lucas Kim', 'Ava Martinez', 'Ethan Nguyen',
        'Mia Robinson', 'James Wilson', 'Isabella Lee', 'Benjamin Clark', 'Charlotte Lewis', 'Daniel Walker',
        'Amelia Hall', 'Henry Young', 'Harper Allen', 'Rohan Sharma', 'Ananya Iyer'],
  ARRAY['Software Engineer', 'Product Designer', 'Data Analyst', 'HR Specialist', 'Account Executive', 'Recruiter',
        'Financial Analyst', 'Marketing Manager', 'Sales Engineer', 'Customer Success', 'Operations Lead',
        'Legal Counsel', 'Software Engineer', 'Office Manager', 'QA Engineer', 'Product Manager',
        'Data Scientist', 'UX Researcher']
) AS x(n, t);

-- 30 days of realistic ticket history so the dashboard and charts have data
DO $$
DECLARE
  net TEXT[] := ARRAY['VPN keeps disconnecting', 'Wi-Fi drops in the conference room', 'Cannot reach the shared drive',
    'Internet very slow on 3rd floor', 'VPN login fails with MFA error', 'Zoom calls lagging and freezing',
    'Internal sites not loading (DNS)', 'Cannot connect to the office network'];
  hw TEXT[] := ARRAY['Laptop will not charge', 'External monitor flickering', 'Keyboard keys sticking', 'Laptop overheating',
    'Docking station not detecting display', 'Battery drains very fast', 'Webcam not working', 'Laptop screen cracked'];
  sw TEXT[] := ARRAY['Outlook crashes on start', 'Cannot access Salesforce', 'Excel macro error', 'Password reset for Jira',
    'Slack notifications not arriving', 'Adobe Acrobat license expired', 'Teams screen share not working',
    'Need access to the finance folder'];
  glx TEXT[] := ARRAY['Printer not working', 'Email not syncing on phone', 'Laptop running slow', 'Password expired',
    'Cannot open shared calendar', 'New monitor request'];
  i INT; o INT; n INT; cat INT; team INT; r FLOAT; pri TEXT; ttl TEXT;
  resp_min INT; res_min INT; created TIMESTAMPTZ; first_resp TIMESTAMPTZ; resolved TIMESTAMPTZ;
  st TEXT; esc BOOLEAN; rating INT; requester INT; agent INT; tid INT;
BEGIN
  PERFORM setseed(0.42);
  FOR o IN 1..2 LOOP
    n := CASE WHEN o = 1 THEN 260 ELSE 45 END;
    FOR i IN 1..n LOOP
      -- more tickets in recent days, fewer at weekends
      created := now() - (power(random(), 1.3) * interval '30 days');
      IF extract(isodow FROM created) >= 6 AND random() < 0.6 THEN
        created := created - interval '2 days';
      END IF;

      IF o = 1 THEN
        cat := 1 + floor(random() * 3)::int;
        ttl := CASE cat WHEN 1 THEN net[1 + floor(random() * 8)::int]
                        WHEN 2 THEN hw[1 + floor(random() * 8)::int]
                        ELSE sw[1 + floor(random() * 8)::int] END;
      ELSE
        cat := 4;
        ttl := glx[1 + floor(random() * 6)::int];
      END IF;
      SELECT team_id INTO team FROM categories WHERE id = cat;

      r := random();
      pri := CASE WHEN r < 0.07 THEN 'P1' WHEN r < 0.27 THEN 'P2' WHEN r < 0.80 THEN 'P3' ELSE 'P4' END;
      SELECT response_minutes, resolution_minutes INTO resp_min, res_min FROM sla_policies WHERE org_id = o AND priority = pri;

      SELECT id INTO requester FROM users WHERE org_id = o AND role = 'employee' ORDER BY random() LIMIT 1;
      SELECT id INTO agent FROM users WHERE org_id = o AND team_id = team AND role = 'agent' ORDER BY random() LIMIT 1;

      first_resp := created + (random() * 1.04 * resp_min) * interval '1 minute';
      IF first_resp > now() THEN first_resp := NULL; END IF;
      resolved := created + (0.08 + random() * 0.98) * res_min * interval '1 minute';
      IF resolved > now() - interval '10 minutes' OR first_resp IS NULL THEN resolved := NULL; END IF;

      IF resolved IS NOT NULL THEN
        st := CASE WHEN resolved < now() - interval '3 days' THEN 'closed' ELSE 'resolved' END;
      ELSIF first_resp IS NULL THEN
        st := 'open';
      ELSE
        st := CASE WHEN random() < 0.7 THEN 'in_progress' ELSE 'waiting' END;
      END IF;

      esc := (first_resp IS NOT NULL AND first_resp > created + resp_min * interval '1 minute')
          OR (resolved IS NOT NULL AND resolved > created + res_min * interval '1 minute')
          OR (resolved IS NULL AND created + res_min * interval '1 minute' < now())
          OR (first_resp IS NULL AND created + resp_min * interval '1 minute' < now());

      rating := NULL;
      IF resolved IS NOT NULL AND random() < 0.6 THEN
        r := random();
        rating := CASE WHEN r < 0.04 THEN 1 WHEN r < 0.10 THEN 2 WHEN r < 0.24 THEN 3 WHEN r < 0.55 THEN 4 ELSE 5 END;
        IF esc THEN rating := greatest(1, rating - 2); END IF;
      END IF;

      INSERT INTO tickets (org_id, type, title, category_id, priority, status, requester_id, team_id, assignee_id,
                           response_due_at, resolution_due_at, first_response_at, resolved_at, escalated,
                           csat_rating, created_at, updated_at)
      VALUES (o, 'incident', ttl, cat, pri, st, requester, team, agent,
              created + resp_min * interval '1 minute', created + res_min * interval '1 minute',
              first_resp, resolved, esc, rating, created, coalesce(resolved, first_resp, created))
      RETURNING id INTO tid;

      INSERT INTO audit_log (org_id, user_id, ticket_id, action, details, created_at) VALUES
        (o, requester, tid, 'ticket.created', jsonb_build_object('priority', pri, 'type', 'incident'), created),
        (o, NULL, tid, 'ticket.assigned', jsonb_build_object('to', (SELECT name FROM users WHERE id = agent), 'by', 'auto (round-robin)'), created);
      IF resolved IS NOT NULL THEN
        INSERT INTO audit_log (org_id, user_id, ticket_id, action, details, created_at)
        VALUES (o, agent, tid, 'ticket.status_changed', jsonb_build_object('from', 'in_progress', 'to', 'resolved'), resolved);
      END IF;
    END LOOP;
  END LOOP;
END $$;
