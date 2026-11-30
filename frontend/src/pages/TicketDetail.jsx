import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth, isStaff } from '../auth.jsx';
import { useLiveEvent } from '../realtime.jsx';
import { PriorityBadge, SlaBadge, StatusBadge, TypeBadge, Stars, formatDate, label } from '../components/Badges.jsx';

const STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'];

/** Human-readable text for an audit entry. */
function describe(entry) {
  const d = entry.details || {};
  switch (entry.action) {
    case 'ticket.created': return `created the ${d.type || 'ticket'} (${d.priority})`;
    case 'ticket.assigned': return `assigned it to ${d.to}${d.by ? ` – ${d.by}` : ''}`;
    case 'ticket.status_changed': return `changed status ${d.from ? `${label(d.from)} → ` : 'to '}${label(d.to)}${d.via ? ` (${d.via})` : ''}`;
    case 'ticket.priority_changed': return `changed priority ${d.from} → ${d.to}`;
    case 'ticket.commented': return 'replied';
    case 'ticket.internal_note': return 'added an internal note';
    case 'ticket.escalated': return `escalated it (missed ${d.missed} SLA)`;
    case 'ticket.linked_incident': return `linked it to incident "${d.incident}"`;
    case 'ticket.unlinked_incident': return 'unlinked it from the incident';
    case 'ticket.rated': return `rated the support ${d.rating}/5`;
    case 'ticket.auto_closed': return 'closed it automatically';
    case 'approval.requested': return 'sent it to the manager for approval';
    case 'approval.approved': return 'approved the request';
    case 'approval.rejected': return 'rejected the request';
    default: return entry.action;
  }
}

/** 1–5 star rating form shown to the requester once the ticket is resolved. */
function Feedback({ ticket, onDone }) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  async function send() {
    await api(`/tickets/${ticket.id}/feedback`, { method: 'POST', body: { rating, comment } });
    onDone();
  }
  return (
    <div className="card feedback">
      <h3>How did we do?</h3>
      <div className="star-picker">
        {[1, 2, 3, 4, 5].map((n) => (
          <button key={n} type="button" className={n <= rating ? 'on' : ''} onClick={() => setRating(n)}>★</button>
        ))}
      </div>
      <textarea rows="2" placeholder="Comments (optional)" value={comment} onChange={(e) => setComment(e.target.value)} />
      <button disabled={!rating} onClick={send}>Send feedback</button>
    </div>
  );
}

export default function TicketDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const staff = isStaff(user);
  const [ticket, setTicket] = useState(null);
  const [agents, setAgents] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [canned, setCanned] = useState([]);
  const [comment, setComment] = useState('');
  const [internal, setInternal] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api(`/tickets/${id}`).then(setTicket).catch((e) => setError(e.message));
  }, [id]);

  useLiveEvent(['tickets.changed'], (e) => (e.ticketId === null || e.ticketId === Number(id)) && load());

  useEffect(() => {
    load();
    if (staff) {
      api('/agents').then(setAgents);
      api('/incidents?status=active').then(setIncidents);
      api('/canned-responses').then(setCanned);
    }
  }, [load, staff]);

  async function change(body) {
    try {
      setError('');
      await api(`/tickets/${id}`, { method: 'PATCH', body });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function decide(decision) {
    try {
      await api(`/tickets/${id}/approval`, { method: 'POST', body: { decision } });
      load();
    } catch (e) {
      setError(e.message);
    }
  }

  async function addComment(e) {
    e.preventDefault();
    if (!comment.trim()) return;
    try {
      await api(`/tickets/${id}/comments`, { method: 'POST', body: { body: comment, internal } });
      setComment('');
      setInternal(false);
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  if (error && !ticket) return <p className="error">{error}</p>;
  if (!ticket) return <p className="muted">Loading…</p>;

  const pending = ticket.approval_status === 'pending';
  const iAmApprover = pending && ticket.approver_id === user.id;
  const canRate = ticket.requester_id === user.id && ['resolved', 'closed'].includes(ticket.status) && !ticket.csat_rating;

  return (
    <div className="two-col wide-left">
      <div>
        {iAmApprover && (
          <div className="card approval-box">
            <strong>{ticket.requester} needs your approval for this request.</strong>
            <div className="approval-actions">
              <button onClick={() => decide('approved')}>Approve</button>
              <button className="danger" onClick={() => decide('rejected')}>Reject</button>
            </div>
          </div>
        )}

        <div className="card">
          <div className="ticket-head">
            <h2>#{ticket.id} {ticket.title}</h2>
            <div className="badges">
              <TypeBadge type={ticket.type} />
              <PriorityBadge priority={ticket.priority} />
              <StatusBadge status={ticket.status} />
              <SlaBadge ticket={ticket} />
            </div>
          </div>
          {ticket.incident_title && (
            <p className="linked-incident">Part of major incident: <strong>{ticket.incident_title}</strong> ({ticket.incident_status})</p>
          )}
          <p className="description">{ticket.description || <em className="muted">No description</em>}</p>
          <dl className="facts">
            <dt>Requester</dt><dd>{ticket.requester}</dd>
            {ticket.catalog_item && (<><dt>Catalog item</dt><dd>{ticket.catalog_item}</dd></>)}
            {ticket.approver && (<><dt>Approval</dt><dd>{label(ticket.approval_status)} by {ticket.approver}</dd></>)}
            <dt>Category</dt><dd>{ticket.category}</dd>
            <dt>Team</dt><dd>{ticket.team}</dd>
            <dt>Assignee</dt><dd>{ticket.assignee || '—'}</dd>
            {ticket.asset_tag && (<><dt>Device</dt><dd>{ticket.asset_tag} – {ticket.asset_name}</dd></>)}
            <dt>Respond by</dt><dd>{formatDate(ticket.response_due_at)}</dd>
            <dt>Resolve by</dt><dd>{formatDate(ticket.resolution_due_at)}</dd>
            <dt>First response</dt><dd>{formatDate(ticket.first_response_at)}</dd>
            <dt>Resolved</dt><dd>{formatDate(ticket.resolved_at)}</dd>
            {ticket.csat_rating && (<><dt>Rating</dt><dd><Stars value={ticket.csat_rating} /> {ticket.csat_comment}</dd></>)}
          </dl>
        </div>

        {canRate && <Feedback ticket={ticket} onDone={load} />}

        <div className="card">
          <h3>Conversation</h3>
          {ticket.comments.length === 0 && <p className="muted">No comments yet.</p>}
          {ticket.comments.map((c) => (
            <div key={c.id} className={`comment ${c.internal ? 'internal' : c.author_role === 'employee' ? '' : 'staff'}`}>
              <div className="comment-meta">{c.author} · {formatDate(c.created_at)}{c.internal && ' · internal note'}</div>
              <div>{c.body}</div>
            </div>
          ))}
          <form onSubmit={addComment} className="comment-form">
            {staff && canned.length > 0 && (
              <select value="" onChange={(e) => setComment(e.target.value)}>
                <option value="">Insert a canned response…</option>
                {canned.map((c) => <option key={c.id} value={c.body}>{c.title}</option>)}
              </select>
            )}
            <textarea rows="3" value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Write a reply…" />
            <div className="comment-actions">
              {staff && (
                <label className="check">
                  <input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note (IT only)
                </label>
              )}
              <button>{internal ? 'Add note' : 'Send reply'}</button>
            </div>
          </form>
        </div>
      </div>

      <div>
        {staff && !pending && ticket.status !== 'rejected' && (
          <div className="card form">
            <h3>Manage</h3>
            <label>Status
              <select value={ticket.status} onChange={(e) => change({ status: e.target.value })}>
                {STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
              </select>
            </label>
            <label>Priority
              <select value={ticket.priority} onChange={(e) => change({ priority: e.target.value })}>
                {['P1', 'P2', 'P3', 'P4'].map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <label>Assignee
              <select value={ticket.assignee_id || ''} onChange={(e) => change({ assignee_id: Number(e.target.value) })}>
                <option value="" disabled>Unassigned</option>
                {agents.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.team})</option>)}
              </select>
            </label>
            <label>Major incident
              <select value={ticket.incident_id || ''} onChange={(e) => change({ incident_id: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Not linked</option>
                {incidents.map((i) => <option key={i.id} value={i.id}>{i.title}</option>)}
                {ticket.incident_id && !incidents.some((i) => i.id === ticket.incident_id) && (
                  <option value={ticket.incident_id}>{ticket.incident_title}</option>
                )}
              </select>
            </label>
            {error && <p className="error">{error}</p>}
          </div>
        )}

        <div className="card">
          <h3>Audit trail</h3>
          <ul className="timeline">
            {ticket.audit.map((a, i) => (
              <li key={i} className={a.action === 'ticket.escalated' ? 'escalated' : ''}>
                <div><strong>{a.actor}</strong> {describe(a)}</div>
                <div className="muted small">{formatDate(a.created_at)}</div>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
