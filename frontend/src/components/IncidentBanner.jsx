import { useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { api } from '../api.js';
import { useLiveEvent } from '../realtime.jsx';

/** Red banner shown to everyone in the organization while a major incident is active. */
export default function IncidentBanner() {
  const [incidents, setIncidents] = useState([]);

  const load = () => api('/incidents?status=active').then(setIncidents).catch(() => {});
  useEffect(() => {
    load();
  }, []);
  useLiveEvent(['incident'], load); // appears and disappears instantly for everyone

  if (incidents.length === 0) return null;
  return (
    <div className="incident-banner">
      {incidents.map((i) => (
        <div key={i.id} className="incident-line">
          <AlertTriangle size={16} />
          <strong>{i.severity.toUpperCase()} incident:</strong> {i.title}
          {i.message && <> – {i.message}</>}
          <span className="muted-light"> · IT is working on it, no need to open a new ticket.</span>
        </div>
      ))}
    </div>
  );
}
