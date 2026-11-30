import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { label } from '../components/Badges.jsx';

const ROLES = ['employee', 'agent', 'team_lead', 'admin'];
const SAMPLE_CSV = 'email,name,role,team\nnew.hire@acme.com,New Hire,employee,\nnew.agent@acme.com,New Agent,agent,Network';

/** User management for admins: roles, teams, managers, and bulk CSV onboarding. */
export default function Users() {
  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [form, setForm] = useState({ email: '', name: '', role: 'employee', team_id: '', manager_id: '' });
  const [csv, setCsv] = useState(SAMPLE_CSV);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = () => api('/admin/users').then(setUsers).catch((e) => setError(e.message));
  useEffect(() => {
    load();
    api('/teams').then(setTeams);
  }, []);

  async function update(user, body) {
    try {
      setError('');
      await api(`/admin/users/${user.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function create(e) {
    e.preventDefault();
    try {
      setError('');
      await api('/admin/users', {
        method: 'POST',
        body: { ...form, team_id: form.team_id ? Number(form.team_id) : null, manager_id: form.manager_id ? Number(form.manager_id) : null },
      });
      setForm({ email: '', name: '', role: 'employee', team_id: '', manager_id: '' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function importCsv() {
    try {
      const result = await api('/admin/users/import', { method: 'POST', body: { csv } });
      setMessage(`Imported ${result.created.length} user(s), skipped ${result.skipped.length}.`);
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  const toId = (v) => (v ? Number(v) : null);

  return (
    <div>
      <div className="page-head"><h1>Users</h1></div>
      {error && <p className="error">{error}</p>}
      <div className="card">
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Team</th><th>Manager (approves requests)</th></tr></thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  <select value={u.role} onChange={(e) => update(u, { role: e.target.value })}>
                    {ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}
                  </select>
                </td>
                <td>
                  <select value={u.team_id || ''} onChange={(e) => update(u, { team_id: toId(e.target.value) })}>
                    <option value="">—</option>
                    {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                </td>
                <td>
                  <select value={u.manager_id || ''} onChange={(e) => update(u, { manager_id: toId(e.target.value) })}>
                    <option value="">—</option>
                    {users.filter((m) => m.id !== u.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="two-col">
        <form className="card form" onSubmit={create}>
          <h3>Add a user</h3>
          <label>Name<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label>Email<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <label>Role
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
              {ROLES.map((r) => <option key={r} value={r}>{label(r)}</option>)}
            </select>
          </label>
          <label>Team
            <select value={form.team_id} onChange={(e) => setForm({ ...form, team_id: e.target.value })}>
              <option value="">—</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          <label>Manager
            <select value={form.manager_id} onChange={(e) => setForm({ ...form, manager_id: e.target.value })}>
              <option value="">—</option>
              {users.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <button>Add user</button>
        </form>

        <div className="card form">
          <h3>Bulk import (CSV)</h3>
          <p className="muted small">Columns: email, name, role, team. Existing emails are skipped.</p>
          <textarea rows="8" value={csv} onChange={(e) => setCsv(e.target.value)} className="mono" />
          <button type="button" onClick={importCsv}>Import users</button>
          {message && <p className="muted">{message}</p>}
        </div>
      </div>
    </div>
  );
}
