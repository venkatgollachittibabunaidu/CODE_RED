import { useNavigate } from 'react-router-dom';
import { Bell, X } from 'lucide-react';
import { useRealtime } from '../realtime.jsx';

/** Pop-up cards for notifications that arrive live. */
export default function Toasts() {
  const { toasts, dismissToast } = useRealtime();
  const navigate = useNavigate();
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className="toast" onClick={() => { dismissToast(t.id); if (t.link) navigate(t.link); }}>
          <div className="toast-icon"><Bell size={16} /></div>
          <div className="toast-text">
            <strong>{t.title}</strong>
            <span>{t.body}</span>
          </div>
          <button className="toast-close" onClick={(e) => { e.stopPropagation(); dismissToast(t.id); }}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}
