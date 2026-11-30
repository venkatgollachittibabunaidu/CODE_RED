// Small visual helpers shared by the pages.

export const label = (value) => String(value).replace(/_/g, ' ');

export function StatusBadge({ status }) {
  return <span className={`badge status-${status}`}>{label(status)}</span>;
}

export function PriorityBadge({ priority }) {
  return <span className={`badge prio-${priority}`}>{priority}</span>;
}

export function TypeBadge({ type }) {
  return <span className={`badge type-${type}`}>{type}</span>;
}

/** Shows how long until the SLA deadline (or that it was missed). */
export function SlaBadge({ ticket }) {
  if (ticket.escalated) return <span className="badge sla-breach">Escalated</span>;
  if (['resolved', 'closed'].includes(ticket.status)) return <span className="badge sla-ok">Done</span>;
  if (['pending_approval', 'rejected'].includes(ticket.status)) return <span className="badge">—</span>;

  const due = ticket.first_response_at ? ticket.resolution_due_at : ticket.response_due_at;
  if (!due) return null;
  const minutes = Math.round((new Date(due) - Date.now()) / 60000);
  const what = ticket.first_response_at ? 'resolve' : 'respond';
  if (minutes < 0) return <span className="badge sla-breach">Overdue</span>;
  const text = minutes >= 120 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
  return <span className={`badge ${minutes < 30 ? 'sla-warn' : 'sla-ok'}`}>{text} to {what}</span>;
}

export function Stars({ value }) {
  return <span className="stars">{'★'.repeat(value)}{'☆'.repeat(5 - value)}</span>;
}

export const formatDate = (value) => (value ? new Date(value).toLocaleString() : '—');
