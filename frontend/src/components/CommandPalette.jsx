import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Ticket, Laptop, BookOpen } from 'lucide-react';
import { api } from '../api.js';
import { label } from './Badges.jsx';

/** Ctrl/Cmd + K global search across tickets, devices and help articles. */
export default function CommandPalette({ onClose }) {
  const navigate = useNavigate();
  const inputRef = useRef(null);
  const [q, setQ] = useState('');
  const [results, setResults] = useState({ tickets: [], assets: [], articles: [] });
  const [article, setArticle] = useState(null);

  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (q.trim().length < 2) return setResults({ tickets: [], assets: [], articles: [] });
    const timer = setTimeout(() => api(`/search?q=${encodeURIComponent(q)}`).then(setResults).catch(() => {}), 200);
    return () => clearTimeout(timer);
  }, [q]);

  const go = (path) => {
    onClose();
    navigate(path);
  };
  const empty = q.length >= 2 && !results.tickets.length && !results.assets.length && !results.articles.length;

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <div className="palette-input">
          <Search size={18} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by ticket #, title, device tag or help topic…" />
          <kbd>Esc</kbd>
        </div>
        <div className="palette-results">
          {results.tickets.length > 0 && <div className="palette-group">Tickets</div>}
          {results.tickets.map((t) => (
            <button key={`t${t.id}`} className="palette-item" onClick={() => go(`/tickets/${t.id}`)}>
              <Ticket size={16} /> <span>#{t.id} {t.title}</span> <em>{label(t.status)}</em>
            </button>
          ))}
          {results.assets.length > 0 && <div className="palette-group">Devices</div>}
          {results.assets.map((a) => (
            <button key={`a${a.id}`} className="palette-item" onClick={() => go('/assets')}>
              <Laptop size={16} /> <span>{a.tag} – {a.name}</span> <em>{a.assigned_name || 'in stock'}</em>
            </button>
          ))}
          {results.articles.length > 0 && <div className="palette-group">Help articles</div>}
          {results.articles.map((a) => (
            <button key={`k${a.id}`} className="palette-item" onClick={() => setArticle(a)}>
              <BookOpen size={16} /> <span>{a.title}</span>
            </button>
          ))}
          {article && <div className="palette-article"><strong>{article.title}</strong><p>{article.body}</p></div>}
          {empty && <div className="empty">No results for “{q}”.</div>}
          {q.length < 2 && <div className="empty">Type at least 2 characters.</div>}
        </div>
      </div>
    </div>
  );
}
