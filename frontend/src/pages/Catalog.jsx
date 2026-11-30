import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';

/** Service catalog: request standard IT services. Some need manager approval first. */
export default function Catalog() {
  const navigate = useNavigate();
  const [items, setItems] = useState([]);
  const [selected, setSelected] = useState(null);
  const [details, setDetails] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api('/catalog').then(setItems).catch((e) => setError(e.message));
  }, []);

  async function submit(e) {
    e.preventDefault();
    try {
      const ticket = await api('/requests', { method: 'POST', body: { catalog_item_id: selected.id, details } });
      navigate(`/tickets/${ticket.id}`);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div>
      <div className="page-head"><h1>Service catalog</h1></div>
      {error && <p className="error">{error}</p>}
      <div className="catalog">
        {items.map((item) => (
          <button key={item.id} className={`catalog-item ${selected?.id === item.id ? 'selected' : ''}`} onClick={() => setSelected(item)}>
            <strong>{item.name}</strong>
            <span>{item.description}</span>
            <span className="small muted">
              {item.team} · {item.requires_approval ? 'Manager approval needed' : 'No approval needed'}
            </span>
          </button>
        ))}
      </div>

      {selected && (
        <form className="card form narrow" onSubmit={submit}>
          <h3>Request: {selected.name}</h3>
          <label>Details (optional)
            <textarea rows="4" value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Anything IT should know" />
          </label>
          {selected.requires_approval && <p className="muted small">Your manager will be asked to approve this before IT starts.</p>}
          <button>Submit request</button>
        </form>
      )}
    </div>
  );
}
