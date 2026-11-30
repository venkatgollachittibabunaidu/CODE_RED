import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, isStaff } from '../auth.jsx';
import { useLiveEvent } from '../realtime.jsx';
import { PriorityBadge, SlaBadge, StatusBadge, TypeBadge, formatDate, label } from '../components/Badges.jsx';

const STATUSES = ['', 'pending_approval', 'open', 'in_progress', 'waiting', 'resolved', 'closed', 'rejected'];

export default function TicketList() {
  const { user } = useAuth();
  const [tickets, setTickets] = useState([]);
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [mine, setMine] = useState(false);
  const [error, setError] = useState('');

  const load = () => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (type) params.set('type', type);
    if (mine) params.set('mine', 'true');
    api(`/tickets?${params}`).then(setTickets).catch((e) => setError(e.message));
  };
  useLiveEvent(['tickets.changed'], load); // refresh instantly when anything changes
  useEffect(() => {
    load();
    const timer = setInterval(load, 60000); // keep SLA countdowns current
    return () => clearInterval(timer);
  }, [status, type, mine]);

  return (
    <div>
      <div className="page-head">
        <div><h1>{isStaff(user) ? 'Ticket queue' : 'My tickets'}</h1><p className="subtitle">{tickets.length} tickets · updates live</p></div>
        <div className="filters">
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            <option value="incident">Incidents</option>
            <option value="request">Service requests</option>
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>{s ? label(s) : 'All statuses'}</option>
            ))}
          </select>
          {user.role === 'agent' && (
            <label className="check">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Assigned to me
            </label>
          )}
          <Link className="button" to="/tickets/new">+ Report issue</Link>
        </div>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="card">
        <table>
          <thead>
            <tr>
              <th>#</th><th>Title</th><th>Type</th><th>Priority</th><th>Status</th><th>SLA</th>
              <th>Team</th><th>Assignee</th>{isStaff(user) && <th>Requester</th>}<th>Created</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => (
              <tr key={t.id} className={t.escalated ? 'row-escalated' : ''}>
                <td>{t.id}</td>
                <td>
                  <Link to={`/tickets/${t.id}`}>{t.title}</Link>
                  {t.incident_title && <div className="small muted">Linked to: {t.incident_title}</div>}
                </td>
                <td><TypeBadge type={t.type} /></td>
                <td><PriorityBadge priority={t.priority} /></td>
                <td><StatusBadge status={t.status} /></td>
                <td><SlaBadge ticket={t} /></td>
                <td>{t.team}</td>
                <td>{t.assignee || <em className="muted">—</em>}</td>
                {isStaff(user) && <td>{t.requester}</td>}
                <td>{formatDate(t.created_at)}</td>
              </tr>
            ))}
            {tickets.length === 0 && (
              <tr><td colSpan="10" className="muted center">No tickets.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
