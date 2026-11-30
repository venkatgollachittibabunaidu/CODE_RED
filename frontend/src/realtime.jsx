import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { api, getToken } from './api.js';
import { useAuth } from './auth.jsx';

/**
 * Live updates from the server (Server-Sent Events):
 *  - notifications appear in the bell and as toasts instantly
 *  - "tickets.changed" makes lists, the board and ticket pages refresh themselves
 *  - "incident" refreshes the outage banner
 */
const RealtimeContext = createContext(null);

export function RealtimeProvider({ children }) {
  const { user } = useAuth();
  const [notifications, setNotifications] = useState([]);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [connected, setConnected] = useState(false);
  const listeners = useRef(new Set());

  const loadNotifications = useCallback(() => {
    api('/notifications')
      .then((data) => {
        setNotifications(data.items);
        setUnread(data.unread);
      })
      .catch(() => {});
  }, []);

  const dismissToast = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), []);

  useEffect(() => {
    if (!user) return undefined;
    loadNotifications();
    const source = new EventSource(`/api/events?token=${encodeURIComponent(getToken())}`);
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false); // the browser reconnects automatically
    source.onmessage = (message) => {
      const event = JSON.parse(message.data);
      if (event.type === 'notification') {
        setNotifications((list) => [event.notification, ...list].slice(0, 30));
        setUnread((n) => n + 1);
        const toast = { id: event.notification.id, ...event.notification };
        setToasts((list) => [...list, toast].slice(-4));
        setTimeout(() => dismissToast(toast.id), 6000);
      }
      for (const listener of listeners.current) listener(event);
    };
    return () => source.close();
  }, [user, loadNotifications, dismissToast]);

  /** Subscribe to live events; returns an unsubscribe function. */
  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  async function markAllRead() {
    await api('/notifications/read-all', { method: 'POST' });
    setNotifications((list) => list.map((n) => ({ ...n, read: true })));
    setUnread(0);
  }

  async function markRead(id) {
    await api(`/notifications/${id}/read`, { method: 'POST' });
    setNotifications((list) => list.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setUnread((n) => Math.max(0, n - 1));
  }

  return (
    <RealtimeContext.Provider value={{ notifications, unread, toasts, connected, subscribe, markAllRead, markRead, dismissToast }}>
      {children}
    </RealtimeContext.Provider>
  );
}

export const useRealtime = () => useContext(RealtimeContext);

/** Run `callback` whenever a live event of one of `types` arrives (e.g. ['tickets.changed']). */
export function useLiveEvent(types, callback) {
  const { subscribe } = useRealtime();
  const saved = useRef(callback);
  saved.current = callback;
  const key = types.join(',');
  useEffect(
    () =>
      subscribe((event) => {
        if (key.split(',').includes(event.type)) saved.current(event);
      }),
    [subscribe, key]
  );
}
