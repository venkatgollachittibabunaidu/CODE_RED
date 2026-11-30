import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import {
  Inbox, PlusCircle, ShoppingBag, CheckSquare, Laptop, Siren, LayoutDashboard, Users as UsersIcon,
  Columns3, Search, Moon, Sun, LogOut, Headset,
} from 'lucide-react';
import { api } from './api.js';
import { useAuth, isStaff, canSeeDashboard } from './auth.jsx';
import { useTheme } from './theme.jsx';
import { useRealtime, useLiveEvent } from './realtime.jsx';
import Login from './pages/Login.jsx';
import TicketList from './pages/TicketList.jsx';
import NewTicket from './pages/NewTicket.jsx';
import TicketDetail from './pages/TicketDetail.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Catalog from './pages/Catalog.jsx';
import Approvals from './pages/Approvals.jsx';
import Assets from './pages/Assets.jsx';
import Incidents from './pages/Incidents.jsx';
import Users from './pages/Users.jsx';
import Board from './pages/Board.jsx';
import IncidentBanner from './components/IncidentBanner.jsx';
import NotificationBell from './components/NotificationBell.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import Toasts from './components/Toasts.jsx';

const ROLE_LABEL = { employee: 'Employee', agent: 'Agent', team_lead: 'Team Lead', admin: 'Admin' };

function NavItem({ to, icon: Icon, children, badge, end }) {
  return (
    <NavLink to={to} end={end} className="nav-item">
      <Icon size={18} strokeWidth={1.8} />
      <span>{children}</span>
      {badge > 0 && <span className="nav-badge">{badge}</span>}
    </NavLink>
  );
}

export default function App() {
  const { user, signOut } = useAuth();
  const { theme, toggle } = useTheme();
  const { connected } = useRealtime();
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const loadApprovals = () => api('/approvals').then((rows) => setPendingApprovals(rows.length)).catch(() => {});
  useEffect(() => {
    if (user) loadApprovals();
  }, [user]);
  useLiveEvent(['tickets.changed'], () => user && loadApprovals());

  // Ctrl/Cmd + K opens global search
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!user) {
    return (
      <Routes>
        <Route path="*" element={<Login />} />
      </Routes>
    );
  }

  const staff = isStaff(user);
  const admin = user.role === 'admin';
  const initials = user.name.split(' ').map((p) => p[0]).join('').slice(0, 2);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="logo">
          <div className="logo-mark"><Headset size={18} /></div>
          <div>
            <div className="logo-name">ServiceDesk</div>
            <div className="logo-org">{user.org_name}</div>
          </div>
        </div>

        <div className="nav-section">Support</div>
        <NavItem to="/tickets" icon={Inbox} end>{staff ? 'Ticket queue' : 'My tickets'}</NavItem>
        {staff && <NavItem to="/board" icon={Columns3}>Board</NavItem>}
        <NavItem to="/tickets/new" icon={PlusCircle}>Report an issue</NavItem>
        <NavItem to="/catalog" icon={ShoppingBag}>Service catalog</NavItem>
        <NavItem to="/approvals" icon={CheckSquare} badge={pendingApprovals}>Approvals</NavItem>

        <div className="nav-section">Operations</div>
        <NavItem to="/assets" icon={Laptop}>{staff ? 'Assets' : 'My devices'}</NavItem>
        {staff && <NavItem to="/incidents" icon={Siren}>Major incidents</NavItem>}
        {canSeeDashboard(user) && <NavItem to="/dashboard" icon={LayoutDashboard}>Analytics</NavItem>}
        {admin && <NavItem to="/users" icon={UsersIcon}>Users</NavItem>}

        <div className="sidebar-footer">
          <span className={`live-dot ${connected ? 'on' : ''}`} /> {connected ? 'Live updates on' : 'Connecting…'}
        </div>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <button className="search-trigger" onClick={() => setPaletteOpen(true)}>
            <Search size={16} /> Search tickets, devices, articles…
            <kbd>⌘K</kbd>
          </button>
          <div className="topbar-right">
            <button className="icon-btn" onClick={toggle} title="Toggle dark mode">
              {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <NotificationBell />
            <div className="user-chip">
              <div className="avatar">{initials}</div>
              <div>
                <div className="user-name">{user.name}</div>
                <div className="user-role">{ROLE_LABEL[user.role]}</div>
              </div>
            </div>
            <button className="icon-btn" onClick={signOut} title="Sign out"><LogOut size={18} /></button>
          </div>
        </header>
        <IncidentBanner />
        <main className="content">
          <Routes>
            <Route path="/tickets" element={<TicketList />} />
            <Route path="/tickets/new" element={<NewTicket />} />
            <Route path="/tickets/:id" element={<TicketDetail />} />
            {staff && <Route path="/board" element={<Board />} />}
            <Route path="/catalog" element={<Catalog />} />
            <Route path="/approvals" element={<Approvals onChange={setPendingApprovals} />} />
            <Route path="/assets" element={<Assets />} />
            {staff && <Route path="/incidents" element={<Incidents />} />}
            {canSeeDashboard(user) && <Route path="/dashboard" element={<Dashboard />} />}
            {admin && <Route path="/users" element={<Users />} />}
            <Route path="*" element={<Navigate to={canSeeDashboard(user) ? '/dashboard' : '/tickets'} replace />} />
          </Routes>
        </main>
      </div>

      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
      <Toasts />
    </div>
  );
}
