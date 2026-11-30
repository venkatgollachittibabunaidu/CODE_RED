import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { formatDate } from '../components/Badges.jsx';

/** Requests from the user's direct reports that wait for their decision. */
export default function Approvals({ onChange }) {
  const [rows, setRows] = useState([]);
  const [notes, setNotes] = useState({});
  const [error, setError] = useState('');

  function load() {
    api('/approvals')
      .then((data) => {
        setRows(data);
        onChange?.(data.length);
      })
      .catch((e) => setError(e.message));
  }
  useEffect(load, []);

  async function decide(id, decision) {
    try {
      await api(`/tickets/${id}/approval`, { method: 'POST', body: { decision, note: notes[id] || '' } });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div>
      <div className="page-head"><h1>Approvals</h1></div>
      {error && <p className="error">{error}</p>}
      {rows.length === 0 && <div className="card muted">Nothing is waiting for your approval.</div>}
      {rows.map((t) => (
        <div key={t.id} className="card approval">
          <div>
            <Link to={`/tickets/${t.id}`}><strong>#{t.id} {t.title}</strong></Link>
            <div className="muted small">Requested by {t.requester} · {formatDate(t.created_at)} · goes to {t.team}</div>
            {t.description && <p>{t.description}</p>}
          </div>
          <div className="approval-actions">
            <input placeholder="Note (optional)" value={notes[t.id] || ''} onChange={(e) => setNotes({ ...notes, [t.id]: e.target.value })} />
            <button onClick={() => decide(t.id, 'approved')}>Approve</button>
            <button className="danger" onClick={() => decide(t.id, 'rejected')}>Reject</button>
          </div>
        </div>
      ))}
    </div>
  );
}
