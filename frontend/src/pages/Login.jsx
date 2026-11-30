import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GoogleLogin } from '@react-oauth/google';
import { Headset, Sparkles, Timer, ShieldCheck, Building2, Radio } from 'lucide-react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';

const FEATURES = [
  { icon: Building2, title: 'Multi-tenant', text: 'Every company gets its own isolated workspace.' },
  { icon: Timer, title: 'SLA automation', text: 'Deadlines, escalations and alerts handled for you.' },
  { icon: Sparkles, title: 'Smart triage', text: 'Machine learning routes tickets to the right team.' },
  { icon: Radio, title: 'Real-time', text: 'Live notifications, boards and dashboards.' },
  { icon: ShieldCheck, title: 'Enterprise-ready', text: 'SSO, role-based access and a full audit trail.' },
];

const ROLE_ORDER = { admin: 0, team_lead: 1, agent: 2, employee: 3 };

export default function Login() {
  const { signIn } = useAuth();
  const navigate = useNavigate();
  const [demoUsers, setDemoUsers] = useState([]);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/auth/demo-users').then(setDemoUsers).catch((e) => setError(e.message));
  }, []);

  async function finish(promise) {
    try {
      signIn(await promise);
      navigate('/');
    } catch (e) {
      setError(e.message);
    }
  }

  const byOrg = demoUsers.reduce((groups, u) => {
    (groups[u.org_name] ||= []).push(u);
    return groups;
  }, {});

  return (
    <div className="login-page">
      <section className="login-hero">
        <div className="logo light">
          <div className="logo-mark"><Headset size={20} /></div>
          <div className="logo-name">ServiceDesk</div>
        </div>
        <h1>Enterprise IT support, on autopilot.</h1>
        <p>Tickets, service requests, approvals, assets and major incidents – one platform for every company you support.</p>
        <div className="hero-features">
          {FEATURES.map((f) => (
            <div key={f.title} className="hero-feature">
              <f.icon size={20} />
              <div><strong>{f.title}</strong><span>{f.text}</span></div>
            </div>
          ))}
        </div>
        <div className="hero-foot">CMPE 272 · Enterprise Software Platforms · Team Code Red</div>
      </section>

      <section className="login-panel">
        <h2>Sign in</h2>
        <p className="muted">Use your company Google account, or pick a demo account.</p>

        {import.meta.env.VITE_GOOGLE_CLIENT_ID && (
          <div className="google">
            <GoogleLogin
              onSuccess={(cred) => finish(api('/auth/google', { method: 'POST', body: { credential: cred.credential } }))}
              onError={() => setError('Google sign-in failed')}
              width="360"
            />
            <div className="divider"><span>or</span></div>
          </div>
        )}

        {error && <p className="error">{error}</p>}

        {Object.entries(byOrg).map(([org, users]) => (
          <div key={org} className="demo-org">
            <h4>{org}</h4>
            <div className="demo-grid">
              {[...users].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]).map((u) => (
                <button key={u.id} className="demo-user" onClick={() => finish(api('/auth/login', { method: 'POST', body: { email: u.email } }))}>
                  <span className="avatar">{u.name.split(' ').map((p) => p[0]).join('')}</span>
                  <span className="demo-text">
                    <strong>{u.name}</strong>
                    <span>{u.role.replace('_', ' ')}{u.title ? ` · ${u.title}` : ''}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
