import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, isStaff } from '../auth.jsx';
import { StatusBadge, formatDate, label } from '../components/Badges.jsx';

const TYPES = ['laptop', 'desktop', 'monitor', 'phone', 'software', 'other'];
const STATUSES = ['in_use', 'in_stock', 'repair', 'retired'];

/** IT asset inventory. Employees see their own devices; IT staff see everything; admins edit. */
export default function Assets() {
  const { user } = useAuth();
  const admin = user.role === 'admin';
  const [assets, setAssets] = useState([]);
  const [people, setPeople] = useState([]);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(null); // asset whose ticket history is shown
  const [form, setForm] = useState({ tag: '', name: '', type: 'laptop', serial: '', assigned_to: '' });
  const [error, setError] = useState('');

  function load() {
    api(`/assets${search ? `?q=${encodeURIComponent(search)}` : ''}`).then(setAssets).catch((e) => setError(e.message));
  }
  useEffect(load, [search]);
  useEffect(() => {
    if (isStaff(user)) api('/people').then(setPeople);
  }, [user]);

  async function showHistory(asset) {
    setOpen(open?.id === asset.id ? null : await api(`/assets/${asset.id}`));
  }

  async function update(asset, body) {
    try {
      await api(`/assets/${asset.id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function create(e) {
    e.preventDefault();
    try {
      await api('/assets', { method: 'POST', body: { ...form, assigned_to: form.assigned_to ? Number(form.assigned_to) : null } });
      setForm({ tag: '', name: '', type: 'laptop', serial: '', assigned_to: '' });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <div className="page-head">
        <h1>{isStaff(user) ? 'IT assets' : 'My devices'}</h1>
        {isStaff(user) && <input className="search" placeholder="Search tag, model or person" value={search} onChange={(e) => setSearch(e.target.value)} />}
      </div>
      {error && <p className="error">{error}</p>}

      <div className="card">
        <table>
          <thead>
            <tr><th>Tag</th><th>Device</th><th>Type</th><th>Serial</th><th>Status</th><th>Assigned to</th><th>Tickets</th></tr>
          </thead>
          <tbody>
            {assets.map((a) => (
              <tr key={a.id}>
                <td><button className="link-dark" onClick={() => showHistory(a)}>{a.tag}</button></td>
                <td>{a.name}</td>
                <td>{a.type}</td>
                <td>{a.serial || '—'}</td>
                <td>
                  {admin ? (
                    <select value={a.status} onChange={(e) => update(a, { status: e.target.value })}>
                      {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                    </select>
                  ) : <StatusBadge status={a.status} />}
                </td>
                <td>
                  {admin ? (
                    <select value={a.assigned_to || ''} onChange={(e) => update(a, { assigned_to: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">— nobody —</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  ) : a.assigned_name || '—'}
                </td>
                <td>{a.ticket_count}</td>
              </tr>
            ))}
            {assets.length === 0 && <tr><td colSpan="7" className="muted center">No assets.</td></tr>}
          </tbody>
        </table>
      </div>

      {open && (
        <div className="card">
          <h3>Support history – {open.tag} ({open.name})</h3>
          {open.tickets.length === 0 ? <p className="muted">No tickets for this device.</p> : (
            <ul>
              {open.tickets.map((t) => (
                <li key={t.id}><Link to={`/tickets/${t.id}`}>#{t.id} {t.title}</Link> · {label(t.status)} · {formatDate(t.created_at)}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {admin && (
        <form className="card form inline-form" onSubmit={create}>
          <h3>Register a device</h3>
          <input placeholder="Asset tag (e.g. ACME-LT-010)" value={form.tag} onChange={(e) => setForm({ ...form, tag: e.target.value })} required />
          <input placeholder="Model" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            {TYPES.map((t) => <option key={t}>{t}</option>)}
          </select>
          <input placeholder="Serial" value={form.serial} onChange={(e) => setForm({ ...form, serial: e.target.value })} />
          <select value={form.assigned_to} onChange={(e) => setForm({ ...form, assigned_to: e.target.value })}>
            <option value="">In stock (nobody)</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button>Add device</button>
        </form>
      )}
    </div>
  );
}
