import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { apiFetch } from './api';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Header from './components/Header';
import HomePage from './pages/HomePage';
import GalleryPage from './pages/GalleryPage';
import StudioPage from './pages/StudioPage';
import PersonalPortalPage from './pages/PersonalPortalPage';
import LoginPage from './pages/LoginPage';
import type { PortalByHostResponse } from './types';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function MainSite() {
  return (
    <div className="min-h-screen bg-white">
      <Header />
      <main>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/g/:slug" element={<GalleryPage />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/p/:slug" element={<PersonalPortalPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/join/:code" element={<LoginPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </div>
  );
}

/** Personal domains (e.g. jimmiebond.com) render only that portal plus its public galleries. */
function PortalSite({ slug }: { slug: string }) {
  return (
    <div className="min-h-screen bg-white">
      <Routes>
        <Route path="/" element={<PersonalPortalPage hostSlug={slug} />} />
        <Route path="/g/:slug" element={<GalleryPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}

function HostRouter() {
  const [host, setHost] = useState<PortalByHostResponse | null>(null);

  useEffect(() => {
    apiFetch<PortalByHostResponse>('/api/public/portal-by-host')
      .then(setHost)
      .catch(() => setHost({ matched: false }));
  }, []);

  useEffect(() => {
    if (host?.matched && host.mode === 'redirect' && host.primaryDomain) {
      const target = `https://${host.primaryDomain.replace(/^https?:\/\//, '')}${window.location.pathname}${window.location.search}`;
      window.location.replace(target);
    }
  }, [host]);

  if (!host) return <div className="min-h-screen bg-white" />;
  if (host.matched && host.mode === 'redirect') return <div className="min-h-screen bg-white" />;
  if (host.matched && host.mode === 'portal' && host.slug) return <PortalSite slug={host.slug} />;
  return <MainSite />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <ScrollToTop />
          <HostRouter />
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}
