import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { formatDate } from '../components/Badges.jsx';

/** Major incident management: declare an outage, see linked tickets, resolve them all at once. */
export default function Incidents() {
  const { user } = useAuth();
  const canManage = ['admin', 'team_lead'].includes(user.role);
  const [incidents, setIncidents] = useState([]);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState({ title: '', message: '', severity: 'major' });
  const [error, setError] = useState('');

  const load = () => api('/incidents').then(setIncidents).catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, []);

  async function declare(e) {
    e.preventDefault();
    try {
      await api('/incidents', { method: 'POST', body: form });
      setForm({ title: '', message: '', severity: 'major' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function resolve(incident) {
    const { resolvedTickets } = await api(`/incidents/${incident.id}/resolve`, { method: 'POST', body: {} });
    setError('');
    alert(`Resolved "${incident.title}" and ${resolvedTickets.length} linked ticket(s).`);
    setOpen(null);
    load();
  }

  return (
    <div>
      <div className="page-head"><h1>Major incidents</h1></div>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <table>
          <thead><tr><th>#</th><th>Incident</th><th>Severity</th><th>Status</th><th>Linked tickets</th><th>Declared</th><th /></tr></thead>
          <tbody>
            {incidents.map((i) => (
              <tr key={i.id}>
                <td>{i.id}</td>
                <td><button className="link-dark" onClick={async () => setOpen(await api(`/incidents/${i.id}`))}>{i.title}</button></td>
                <td><span className={`badge sev-${i.severity}`}>{i.severity}</span></td>
                <td><span className={`badge status-${i.status === 'active' ? 'open' : 'resolved'}`}>{i.status}</span></td>
                <td>{i.ticket_count}</td>
                <td>{formatDate(i.created_at)} by {i.created_by_name}</td>
                <td>{canManage && i.status === 'active' && <button className="small-btn" onClick={() => resolve(i)}>Resolve all</button>}</td>
              </tr>
            ))}
            {incidents.length === 0 && <tr><td colSpan="7" className="muted center">No incidents.</td></tr>}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="card">
          <h3>{open.title}</h3>
          <p>{open.message}</p>
          <h4>Linked tickets</h4>
          {open.tickets.length === 0 ? <p className="muted">None yet. Link tickets from the ticket page.</p> : (
            <ul>{open.tickets.map((t) => <li key={t.id}><Link to={`/tickets/${t.id}`}>#{t.id} {t.title}</Link> – {t.requester} ({t.status})</li>)}</ul>
          )}
        </div>
      )}

      {canManage && (
        <form className="card form narrow" onSubmit={declare}>
          <h3>Declare a major incident</h3>
          <label>Title<input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. VPN outage" required /></label>
          <label>Message for employees<textarea rows="3" value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
          <label>Severity
            <select value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value })}>
              <option value="minor">Minor</option><option value="major">Major</option><option value="critical">Critical</option>
            </select>
          </label>
          <button>Declare incident</button>
        </form>
      )}
    </div>
  );
}
