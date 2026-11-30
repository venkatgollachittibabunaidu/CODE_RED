import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useLiveEvent } from '../realtime.jsx';
import { PriorityBadge, SlaBadge, TypeBadge } from '../components/Badges.jsx';

const COLUMNS = [
  { status: 'open', title: 'Open' },
  { status: 'in_progress', title: 'In progress' },
  { status: 'waiting', title: 'Waiting on user' },
  { status: 'resolved', title: 'Resolved' },
];

/** Kanban board for IT staff: drag a card to another column to change its status. */
export default function Board() {
  const { user } = useAuth();
  const [tickets, setTickets] = useState([]);
  const [mine, setMine] = useState(false);
  const [dragging, setDragging] = useState(null);
  const [over, setOver] = useState(null);
  const [error, setError] = useState('');

  const load = () =>
    api(`/tickets${mine ? '?mine=true' : ''}`)
      .then((rows) => setTickets(rows.filter((t) => COLUMNS.some((c) => c.status === t.status))))
      .catch((e) => setError(e.message));
  useEffect(() => {
    load();
  }, [mine]);
  useLiveEvent(['tickets.changed'], load); // other agents' changes appear instantly

  async function drop(status) {
    setOver(null);
    const ticket = tickets.find((t) => t.id === dragging);
    setDragging(null);
    if (!ticket || ticket.status === status) return;
    setTickets((list) => list.map((t) => (t.id === ticket.id ? { ...t, status } : t))); // move it right away
    try {
      setError('');
      await api(`/tickets/${ticket.id}`, { method: 'PATCH', body: { status } });
    } catch (e) {
      setError(e.message);
    }
    load();
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Board</h1>
          <p className="subtitle">Drag a card to change its status. Changes from other agents appear live.</p>
        </div>
        {user.role === 'agent' && (
          <label className="toggle">
            <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only my tickets
          </label>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      <div className="board">
        {COLUMNS.map((col) => {
          const cards = tickets.filter((t) => t.status === col.status);
          return (
            <div
              key={col.status}
              className={`board-col ${over === col.status ? 'drop-target' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(col.status);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={() => drop(col.status)}
            >
              <div className="board-col-head">
                <span className={`col-dot dot-${col.status}`} /> {col.title} <span className="col-count">{cards.length}</span>
              </div>
              {cards.map((t) => (
                <div
                  key={t.id}
                  className={`board-card ${t.escalated ? 'escalated' : ''} ${dragging === t.id ? 'dragging' : ''}`}
                  draggable
                  onDragStart={() => setDragging(t.id)}
                  onDragEnd={() => setDragging(null)}
                >
                  <div className="board-card-top">
                    <span className="muted small">#{t.id}</span>
                    <PriorityBadge priority={t.priority} />
                  </div>
                  <Link to={`/tickets/${t.id}`} className="board-card-title">{t.title}</Link>
                  <div className="board-card-meta">
                    <TypeBadge type={t.type} />
                    <SlaBadge ticket={t} />
                  </div>
                  <div className="board-card-foot">
                    <span>{t.requester}</span>
                    <span className="avatar sm" title={t.assignee || 'Unassigned'}>
                      {(t.assignee || '?').split(' ').map((p) => p[0]).join('').slice(0, 2)}
                    </span>
                  </div>
                </div>
              ))}
              {cards.length === 0 && <div className="board-empty">Drop tickets here</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
