import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Sparkles, BookOpen, Copy } from 'lucide-react';
import { api } from '../api.js';

/**
 * "Report an issue" with smart triage: while the user types, an ML model trained on past tickets
 * suggests the category and priority, flags possible duplicates, and shows matching help articles.
 */
export default function NewTicket() {
  const navigate = useNavigate();
  const [categories, setCategories] = useState([]);
  const [devices, setDevices] = useState([]);
  const [form, setForm] = useState({ title: '', description: '', category_id: '', priority: 'P3', asset_id: '' });
  const [touched, setTouched] = useState({ category: false, priority: false }); // user overrode a suggestion
  const [triage, setTriage] = useState(null);
  const [articles, setArticles] = useState([]);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api('/categories').then((cats) => {
      setCategories(cats);
      if (cats[0]) setForm((f) => ({ ...f, category_id: String(cats[0].id) }));
    });
    api('/assets').then(setDevices).catch(() => {});
  }, []);

  // Ask the triage model and the knowledge base while the user types (debounced)
  const text = `${form.title} ${form.description}`.trim();
  useEffect(() => {
    if (form.title.trim().length < 3) {
      setTriage(null);
      setArticles([]);
      return undefined;
    }
    const timer = setTimeout(async () => {
      const [result, kb] = await Promise.all([
        api(`/triage?text=${encodeURIComponent(text)}`),
        api(`/kb?q=${encodeURIComponent(form.title)}`),
      ]).catch(() => [null, []]);
      if (!result) return;
      setTriage(result);
      setArticles(kb);
      // Apply suggestions unless the user already chose something themselves
      setForm((f) => ({
        ...f,
        category_id: !touched.category && result.category ? String(result.category.id) : f.category_id,
        priority: !touched.priority ? result.priority : f.priority,
      }));
    }, 350);
    return () => clearTimeout(timer);
  }, [text]);

  const update = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const ticket = await api('/tickets', {
        method: 'POST',
        body: { ...form, category_id: Number(form.category_id), asset_id: form.asset_id ? Number(form.asset_id) : null },
      });
      navigate(`/tickets/${ticket.id}`);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Report an issue</h1>
          <p className="subtitle">Describe the problem – smart triage fills in the details for you.</p>
        </div>
      </div>
      <div className="grid-main-side">
        <form className="panel form" onSubmit={submit}>
          <label>What's wrong?
            <input value={form.title} onChange={update('title')} placeholder="e.g. VPN keeps disconnecting" required autoFocus />
          </label>
          <label>Details
            <textarea rows="5" value={form.description} onChange={update('description')} placeholder="When did it start? Any error message?" />
          </label>
          <div className="form-row">
            <label>Category
              <select value={form.category_id} onChange={(e) => { setTouched({ ...touched, category: true }); update('category_id')(e); }}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name} → {c.team}</option>)}
              </select>
            </label>
            <label>Priority
              <select value={form.priority} onChange={(e) => { setTouched({ ...touched, priority: true }); update('priority')(e); }}>
                <option value="P1">P1 – Critical (work stopped)</option>
                <option value="P2">P2 – High</option>
                <option value="P3">P3 – Normal</option>
                <option value="P4">P4 – Low</option>
              </select>
            </label>
          </div>
          <label>Affected device (optional)
            <select value={form.asset_id} onChange={update('asset_id')}>
              <option value="">None</option>
              {devices.map((d) => <option key={d.id} value={d.id}>{d.tag} – {d.name}{d.assigned_name ? ` (${d.assigned_name})` : ''}</option>)}
            </select>
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn-primary" disabled={saving}>{saving ? 'Submitting…' : 'Submit ticket'}</button>
        </form>

        <aside>
          <div className="panel ai-panel">
            <div className="panel-head"><h3><Sparkles size={16} /> Smart triage</h3></div>
            {!triage ? (
              <p className="muted small">Start typing. A machine-learning model trained on your company's past tickets will suggest where this should go.</p>
            ) : (
              <>
                {triage.category && (
                  <div className="ai-row">
                    <span className="muted small">Suggested category</span>
                    <strong>{triage.category.name}</strong>
                    <div className="confidence"><span style={{ width: `${triage.category.confidence * 100}%` }} /></div>
                    <span className="muted small">{Math.round(triage.category.confidence * 100)}% confident · routes to {triage.category.team}</span>
                  </div>
                )}
                <div className="ai-row">
                  <span className="muted small">Suggested priority</span>
                  <strong>{triage.priority}</strong>
                  {triage.reasons.length > 0 && <span className="muted small">because of: {triage.reasons.join(', ')}</span>}
                </div>
                {triage.similar.length > 0 && (
                  <div className="ai-row">
                    <span className="muted small"><Copy size={12} /> Similar open tickets – maybe already reported</span>
                    {triage.similar.map((s) => (
                      <Link key={s.id} to={`/tickets/${s.id}`} className="similar">#{s.id} {s.title} <em>{Math.round(s.similarity * 100)}% match</em></Link>
                    ))}
                    {triage.possibleMajorIncident && <div className="warn-box">Several people report this – IT may declare a major incident.</div>}
                  </div>
                )}
              </>
            )}
          </div>

          <div className="panel">
            <div className="panel-head"><h3><BookOpen size={16} /> Help articles</h3></div>
            {articles.length === 0 ? (
              <p className="muted small">Articles that might solve your issue appear here.</p>
            ) : (
              articles.map((a) => (
                <div key={a.id} className="kb">
                  <strong>{a.title}</strong>
                  <p>{a.body}</p>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
