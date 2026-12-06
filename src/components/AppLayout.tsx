import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../features/auth/authContext';
import { useIsAdmin } from '../features/auth/useIsAdmin';
import { useGoogleAutoSync } from '../features/import/useGoogleAutoSync';
import { useTheme } from '../lib/theme';
import { InvitePrompt } from '../features/card/InvitePrompt';
import { VisitBanner } from '../features/visits/VisitBanner';
import { useCityLocation } from '../features/visits/useCityLocation';
import { useVisitNotices } from '../features/visits/useVisits';
import { FeedbackButton } from '../features/feedback/Feedback';
import { useSupport } from '../features/support/support';
import { MoreApps } from '../features/apps/MoreApps';
import { TrailMark, Wordmark } from './TrailMark';

export function AppLayout() {
  const { signOut, session } = useAuth();
  const { isAdmin } = useIsAdmin();
  // On crowd.xtrails.net the help desk's button replaces the old one (features/support).
  const supportActive = useSupport((s) => s.active);
  const theme = useTheme((s) => s.theme);
  const toggleTheme = useTheme((s) => s.toggle);
  // Mounted here, not on a page, so the sync keeps its cadence wherever the user
  // happens to be in the app.
  const autoSync = useGoogleAutoSync();
  useCityLocation();
  const unread = (useVisitNotices().data ?? []).filter((n) => !n.read_at).length;
  // Phones show four tabs plus More; More grows the glass bar into a sheet with
  // the rest. Desktop ignores this (the rail shows everything).
  const [moreOpen, setMoreOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!moreOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMoreOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moreOpen]);
  const secondaryActive = !['/', '/contacts', '/visits', '/card'].includes(pathname);
  return (
    <div className="app-shell xk-auto">
      {moreOpen && <div className="nav-scrim" onClick={() => setMoreOpen(false)} aria-hidden="true" />}
      <nav
        className={`sidebar lg-tabbar${moreOpen ? ' more-open' : ''}`}
        onClick={(e) => { if (moreOpen && (e.target as HTMLElement).closest('a, button:not(.nav-more)')) setMoreOpen(false); }}
      >
        <div className="brand"><TrailMark /><Wordmark /></div>
        <NavLink to="/" end viewTransition>Map</NavLink>
        <NavLink to="/contacts" viewTransition>Contacts</NavLink>
        <NavLink to="/visits" viewTransition>
          Visits{unread > 0 && <span className="filter-count nav-count">{unread}</span>}
        </NavLink>
        <NavLink to="/card" viewTransition>My card</NavLink>
        <button
          type="button"
          className={`nav-more${secondaryActive ? ' has-active' : ''}`}
          aria-expanded={moreOpen}
          aria-label={moreOpen ? 'Close more' : 'More'}
          onClick={() => setMoreOpen((o) => !o)}
        >
          <span className="nav-more-dots" aria-hidden="true" />
          {moreOpen ? 'Close' : 'More'}
        </button>
        <NavLink to="/history" className="nav-sec" viewTransition>History</NavLink>
        <NavLink to="/mobility" className="nav-sec" viewTransition>Mobility</NavLink>
        {isAdmin && (
          <>
            <NavLink to="/social" className="nav-sec" viewTransition>Social</NavLink>
            <NavLink to="/feed" className="nav-sec" viewTransition>Feed</NavLink>
          </>
        )}
        <NavLink to="/import" className="nav-sec" viewTransition>Import</NavLink>
        <NavLink to="/settings" className="nav-sec" viewTransition>Settings</NavLink>
        <div className="spacer" />
        <MoreApps />
        {autoSync.busy && <div className="sync-note">Syncing Google...</div>}
        {autoSync.problem && (
          <NavLink to="/settings" className="sync-note warn" title={autoSync.problem}>
            Google sync needs attention
          </NavLink>
        )}
        {!supportActive && <FeedbackButton />}
        <button
          className="theme-btn xk-key xk-sm"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? 'Light' : 'Dark'}
        </button>
        <div className="user" data-private>{session?.user.email}</div>
        <button className="signout xk-ghost xk-sm" onClick={signOut}>Sign out</button>
      </nav>
      <main className="content">
        <VisitBanner />
        <Outlet />
        <InvitePrompt />
      </main>
    </div>
  );
}
