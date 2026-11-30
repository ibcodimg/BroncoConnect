import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { BoardClipboardProvider } from './components/BoardClipboard';
import HeaderActions from './components/HeaderActions';
import LivePanels, { LiveButtons } from './components/LivePanels';
import ProfileNudge from './components/ProfileNudge';
import RecentRooms from './components/RecentRooms';
import { UserCardProvider } from './components/UserCard';
import { api } from './lib/api';
import { LiveProvider, useLive } from './lib/live';
import { MuteProvider } from './lib/mutes';
import { SessionProvider, useSession } from './lib/session';
import AdminPage from './pages/AdminPage';
import AnnouncementsPage from './pages/AnnouncementsPage';
import CampusPage from './pages/CampusPage';
import MessagesPage from './pages/MessagesPage';
import PeoplePage from './pages/PeoplePage';
import ProfilePage from './pages/ProfilePage';
import RoomPage from './pages/RoomPage';
import TutoringPage from './pages/TutoringPage';

function Header() {
  const { me, unreadDms, setUnreadDms } = useSession();
  const { unseenAnnouncements, unseenSuggestions, autoModNew } = useLive();
  const myId = me?.publicId;
  const { pathname } = useLocation();
  // Small screens: the nav lives behind a ☰ button. Close it whenever the page changes.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => setMenuOpen(false), [pathname]);

  // Initial unread count; live updates come over the socket.
  useEffect(() => {
    if (!myId) return;
    api
      .conversations()
      .then((c) => setUnreadDms(c.reduce((n, x) => n + x.unread, 0)))
      .catch(() => {});
  }, [myId, setUnreadDms]);

  return (
    <header className={`app-header ${menuOpen ? 'menu-open' : ''}`}>
      <NavLink to="/" className="brand">
        🐴 BroncoConnect
      </NavLink>
      <LiveButtons />
      <button className="menu-toggle" onClick={() => setMenuOpen((v) => !v)} aria-expanded={menuOpen} aria-label="Menu">
        {menuOpen ? '✕' : '☰'}
        {!menuOpen && unreadDms + unseenAnnouncements + unseenSuggestions > 0 && (
          <span className="badge">{unreadDms + unseenAnnouncements + unseenSuggestions}</span>
        )}
      </button>
      <div className="header-menu">
      <nav>
        <NavLink to="/" end>
          Campus
        </NavLink>
        <NavLink to="/room/campus">Campus chat</NavLink>
        <NavLink to="/announcements">
          Website Announcements{unseenAnnouncements > 0 && <span className="badge">{unseenAnnouncements}</span>}
        </NavLink>
        <RecentRooms />
        <NavLink to="/people">People</NavLink>
        <NavLink to="/tutoring">Tutor4Tutor</NavLink>
        <NavLink to="/messages">
          Messages{unreadDms > 0 && <span className="badge">{unreadDms}</span>}
        </NavLink>
        <NavLink to="/profile">{me?.hasDisplayName ? me.displayName : 'Create Profile'}</NavLink>
        {me?.isAdmin && (
          <NavLink to="/admin" title={autoModNew ? `${autoModNew} blocked message(s) to review` : undefined}>
            Admin{autoModNew > 0 && <span className="badge">{autoModNew}</span>}
          </NavLink>
        )}
      </nav>
      <HeaderActions />
      </div>
    </header>
  );
}

function BannedScreen() {
  const { banned } = useSession();
  if (!banned) return null;
  return (
    <div className="banned-screen" role="alert">
      <h1>You've been banned from BroncoConnect</h1>
      {banned.reason && <p>Reason: {banned.reason}</p>}
      <p>{banned.until ? `You can come back after ${new Date(banned.until).toLocaleString()}.` : 'This ban is permanent.'}</p>
    </div>
  );
}

function Shell() {
  const { banned } = useSession();
  if (banned) return <BannedScreen />;
  return (
    <>
      <Header />
      <ProfileNudge />
      <LivePanels />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<CampusPage />} />
          <Route path="/room/:roomId" element={<RoomPage />} />
          <Route path="/people" element={<PeoplePage />} />
          <Route path="/tutoring" element={<TutoringPage />} />
          <Route path="/messages" element={<MessagesPage />} />
          <Route path="/messages/:publicId" element={<MessagesPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/announcements" element={<AnnouncementsPage />} />
          <Route path="/matches" element={<Navigate to="/people" replace />} />
          <Route path="*" element={<p className="page">Page not found.</p>} />
        </Routes>
      </main>
    </>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <MuteProvider>
        <UserCardProvider>
          <BoardClipboardProvider>
            <LiveProvider>
              <Shell />
            </LiveProvider>
          </BoardClipboardProvider>
        </UserCardProvider>
      </MuteProvider>
    </SessionProvider>
  );
}
