import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts';
import { Inbox, AlertTriangle, CheckCircle2, Clock, Star, ShoppingBag, Hourglass, Download, Activity } from 'lucide-react';
import { api, getToken } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useTheme } from '../theme.jsx';
import { useLiveEvent } from '../realtime.jsx';
import { timeAgo } from '../components/NotificationBell.jsx';

function Kpi({ icon: Icon, label, value, suffix = '', tone = '' }) {
  return (
    <div className={`kpi ${tone}`}>
      <div className="kpi-icon"><Icon size={18} /></div>
      <div>
        <div className="kpi-value">{value ?? '—'}{value != null && <span className="kpi-suffix">{suffix}</span>}</div>
        <div className="kpi-label">{label}</div>
      </div>
    </div>
  );
}

/** Tooltip that matches the app's cards, in light and dark mode. */
function ChartTooltip({ active, payload, label: title, unit = '' }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">{title}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="chart-tooltip-row">
          <span className="swatch" style={{ background: p.color }} /> {p.name}: <strong>{p.value}{unit}</strong>
        </div>
      ))}
    </div>
  );
}

const shortDate = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export default function Dashboard() {
  const { user } = useAuth();
  const { colors } = useTheme();
  const isAdmin = user.role === 'admin';
  const [stats, setStats] = useState(null);
  const [trends, setTrends] = useState(null);
  const [policies, setPolicies] = useState([]);
  const [audit, setAudit] = useState([]);
  const [message, setMessage] = useState('');

  function load() {
    api('/admin/dashboard').then(setStats);
    api('/admin/trends').then(setTrends);
    api('/admin/sla-policies').then(setPolicies);
    if (isAdmin) api('/admin/audit').then(setAudit);
  }
  useEffect(load, []);
  useLiveEvent(['tickets.changed'], () => {
    api('/admin/dashboard').then(setStats);
    if (isAdmin) api('/admin/audit').then(setAudit);
  });

  async function savePolicy(p) {
    await api(`/admin/sla-policies/${p.priority}`, { method: 'PUT', body: p });
    setMessage(`Saved ${p.priority} policy`);
  }

  async function runCheck() {
    const { escalated } = await api('/admin/sla-check', { method: 'POST' });
    setMessage(escalated.length ? `Escalated: ${escalated.map((id) => `#${id}`).join(', ')}` : 'No tickets are overdue');
    load();
  }

  // The CSV needs the login token, so fetch it and save it as a file
  async function exportCsv() {
    const res = await fetch('/api/admin/export/tickets.csv', { headers: { Authorization: `Bearer ${getToken()}` } });
    const url = URL.createObjectURL(await res.blob());
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tickets.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  const editPolicy = (i, field, value) => setPolicies(policies.map((p, j) => (j === i ? { ...p, [field]: Number(value) } : p)));

  if (!stats || !trends) return <div className="loading">Loading analytics…</div>;
  const t = stats.totals;
  const axis = { stroke: colors.axis, fontSize: 12, tickLine: false, axisLine: false };
  const daily = trends.daily.map((d) => ({ ...d, label: shortDate(d.day) }));

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Analytics</h1>
          <p className="subtitle">{user.org_name} · live service desk performance</p>
        </div>
        <button className="btn-secondary" onClick={exportCsv}><Download size={16} /> Export CSV</button>
      </div>

      <div className="kpis">
        <Kpi icon={Inbox} label="Open tickets" value={t.open} />
        <Kpi icon={AlertTriangle} label="Escalated (SLA breached)" value={t.escalated} tone="critical" />
        <Kpi icon={CheckCircle2} label="Resolved within SLA" value={t.sla_met_pct} suffix="%" tone="good" />
        <Kpi icon={Clock} label="Average resolution time" value={t.avg_resolution_hours} suffix=" h" />
        <Kpi icon={Star} label={`Customer satisfaction (${t.csat_responses} ratings)`} value={t.csat_avg} suffix=" / 5" />
        <Kpi icon={Activity} label="Total tickets" value={t.total} />
        <Kpi icon={ShoppingBag} label="Service requests" value={t.requests} />
        <Kpi icon={Hourglass} label="Awaiting approval" value={t.pending_approval} />
      </div>

      <div className="panel">
        <div className="panel-head">
          <h3>Tickets created vs resolved</h3>
          <span className="muted small">Last 30 days</span>
        </div>
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={daily} margin={{ top: 8, right: 16, bottom: 0, left: -12 }}>
            <CartesianGrid stroke={colors.grid} vertical={false} />
            <XAxis dataKey="label" {...axis} interval={4} />
            <YAxis {...axis} allowDecimals={false} />
            <Tooltip content={<ChartTooltip />} cursor={{ stroke: colors.axis, strokeDasharray: '3 3' }} />
            <Legend iconType="plainline" wrapperStyle={{ fontSize: 13 }} />
            <Line type="monotone" dataKey="created" name="Created" stroke={colors.series1} strokeWidth={2} dot={false} activeDot={{ r: 5 }} />
            <Line type="monotone" dataKey="resolved" name="Resolved" stroke={colors.series2} strokeWidth={2} dot={false} activeDot={{ r: 5 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>

      <div className="grid-3">
        <div className="panel">
          <div className="panel-head"><h3>Resolved within SLA, by priority</h3></div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={trends.slaByPriority} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barCategoryGap="30%">
              <CartesianGrid stroke={colors.grid} vertical={false} />
              <XAxis dataKey="priority" {...axis} />
              <YAxis {...axis} domain={[0, 100]} unit="%" />
              <Tooltip content={<ChartTooltip unit="%" />} cursor={{ fill: colors.grid, opacity: 0.4 }} />
              <Bar dataKey="met_pct" name="Met SLA" fill={colors.series1} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel">
          <div className="panel-head"><h3>Tickets by category</h3><span className="muted small">30 days</span></div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={trends.byCategory} layout="vertical" margin={{ top: 8, right: 16, bottom: 0, left: 24 }} barCategoryGap="30%">
              <CartesianGrid stroke={colors.grid} horizontal={false} />
              <XAxis type="number" {...axis} allowDecimals={false} />
              <YAxis type="category" dataKey="category" {...axis} width={110} />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: colors.grid, opacity: 0.4 }} />
              <Bar dataKey="count" name="Tickets" fill={colors.series1} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="panel">
          <div className="panel-head"><h3>Satisfaction ratings</h3></div>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={trends.csat.map((c) => ({ ...c, stars: `${c.rating}★` }))} margin={{ top: 8, right: 8, bottom: 0, left: -16 }} barCategoryGap="30%">
              <CartesianGrid stroke={colors.grid} vertical={false} />
              <XAxis dataKey="stars" {...axis} />
              <YAxis {...axis} allowDecimals={false} />
              <Tooltip content={<ChartTooltip />} cursor={{ fill: colors.grid, opacity: 0.4 }} />
              <Bar dataKey="count" name="Ratings" fill={colors.series1} radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h3>Agent performance</h3></div>
          <table className="table">
            <thead><tr><th>Agent</th><th className="num">Open</th><th className="num">Resolved</th><th className="num">Avg. rating</th></tr></thead>
            <tbody>
              {stats.agents.map((a) => (
                <tr key={a.agent}>
                  <td>{a.agent}</td><td className="num">{a.open}</td><td className="num">{a.resolved}</td>
                  <td className="num">{a.csat != null ? `${a.csat} ★` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="panel">
          <div className="panel-head"><h3>Top recurring issues</h3><span className="muted small">30 days</span></div>
          <table className="table">
            <thead><tr><th>Issue</th><th className="num">Tickets</th></tr></thead>
            <tbody>
              {trends.topIssues.map((i) => (<tr key={i.title}><td>{i.title}</td><td className="num">{i.count}</td></tr>))}
            </tbody>
          </table>
          <p className="muted small">Recurring issues are good candidates for a help article or a permanent fix.</p>
        </div>
      </div>

      <div className="grid-2">
        <div className="panel">
          <div className="panel-head"><h3>SLA policies</h3></div>
          <table className="table">
            <thead><tr><th>Priority</th><th>Respond within (min)</th><th>Resolve within (min)</th>{isAdmin && <th />}</tr></thead>
            <tbody>
              {policies.map((p, i) => (
                <tr key={p.priority}>
                  <td><strong>{p.priority}</strong></td>
                  <td>{isAdmin ? <input type="number" min="1" value={p.response_minutes} onChange={(e) => editPolicy(i, 'response_minutes', e.target.value)} /> : p.response_minutes}</td>
                  <td>{isAdmin ? <input type="number" min="1" value={p.resolution_minutes} onChange={(e) => editPolicy(i, 'resolution_minutes', e.target.value)} /> : p.resolution_minutes}</td>
                  {isAdmin && <td><button className="btn-small" onClick={() => savePolicy(p)}>Save</button></td>}
                </tr>
              ))}
            </tbody>
          </table>
          {isAdmin && <button className="btn-secondary" onClick={runCheck}>Run SLA check now</button>}
          {message && <p className="muted small">{message}</p>}
        </div>

        {isAdmin && (
          <div className="panel">
            <div className="panel-head"><h3>Live activity</h3><span className="muted small">audit log</span></div>
            <ul className="activity">
              {audit.slice(0, 10).map((a) => (
                <li key={a.id} className={a.action === 'ticket.escalated' ? 'escalated' : ''}>
                  <span className="activity-dot" />
                  <div>
                    <strong>{a.actor}</strong> <span className="muted">{a.action.replace('.', ' · ').replace(/_/g, ' ')}</span>
                    {a.ticket_id && <> <Link to={`/tickets/${a.ticket_id}`}>#{a.ticket_id}</Link></>}
                    <div className="muted small">{timeAgo(a.created_at)}</div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
