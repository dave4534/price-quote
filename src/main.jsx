import React, {Suspense, lazy, useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import {Banner} from '@astryxdesign/core/Banner';
import {InternationalizationProvider} from '@astryxdesign/core/i18n';
import heIL from '@astryxdesign/core/locales/he-IL.generated.js';
import {Theme, defineTheme} from '@astryxdesign/core/theme';
import {neutralTheme} from '@astryxdesign/theme-neutral';
import {HStack} from '@astryxdesign/core/Layout';
import {Spinner} from '@astryxdesign/core/Spinner';
import {usePath} from './lib/app.js';
import './site.css';

// The admin app and the public pages are separate chunks, so a customer opening
// /q/<token> or /card/<slug> never downloads the admin screens.
const named = (load, name) => lazy(() => load().then((module) => ({default: module[name]})));
const Admin = lazy(() => import('./AdminApp.jsx'));
const PublicQuote = named(() => import('./public/PublicPages.jsx'), 'PublicQuote');
const PublicDocument = named(() => import('./public/PublicPages.jsx'), 'PublicDocument');
const PublicCard = named(() => import('./public/PublicPages.jsx'), 'PublicCard');
const AcceptInvite = named(() => import('./pages/Auth.jsx'), 'AcceptInvite');

// Same look as Loading in components/ui.jsx, kept here so the entry chunk stays small.
const Fallback = () => (
  <HStack justify="center" padding={8}>
    <Spinner />
  </HStack>
);

// After a new deploy the old page chunks are gone, so an open tab fails to load the
// next page. Reload once to pick up the new build (at most once a minute, to avoid a loop).
window.addEventListener('vite:preloadError', (event) => {
  const last = Number(sessionStorage.getItem('chunk-reload') || 0);
  if (Date.now() - last < 60000) return;
  event.preventDefault();
  sessionStorage.setItem('chunk-reload', String(Date.now()));
  window.location.reload();
});

// Surface hierarchy: the page is the grey body colour, cards and the side nav are white surfaces.
const theme = defineTheme({
  name: 'quotedesk',
  extends: neutralTheme,
  color: {accent: '#1d4ed8'},
  components: {'side-nav': {base: {backgroundColor: 'var(--color-background-surface)'}}},
});

function Notices() {
  const [notice, setNotice] = useState(null);
  useEffect(() => {
    let timer;
    const show = (event) => {
      clearTimeout(timer);
      setNotice(event.detail);
      timer = setTimeout(() => setNotice(null), event.detail.status === 'error' ? 6000 : 3000);
    };
    window.addEventListener('notice', show);
    return () => window.removeEventListener('notice', show);
  }, []);
  return (
    <div className="toast" role="status" aria-live="polite">
      {notice && <Banner status={notice.status} title={notice.message} />}
    </div>
  );
}

function App() {
  const [section = '', id = ''] = usePath().split('/').filter(Boolean);
  return (
    <Theme theme={theme} mode="light">
      <InternationalizationProvider locale="he-IL" dir="rtl" messages={{'he-IL': heIL}}>
        <div className="page-root">
          <Suspense fallback={<Fallback />}>
            {section === 'q' ? (
              <PublicQuote token={id} />
            ) : section === 'd' ? (
              <PublicDocument token={id} />
            ) : section === 'card' ? (
              <PublicCard slug={id} />
            ) : section === 'invite' ? (
              <AcceptInvite token={id} />
            ) : (
              <Admin section={section || 'quotes'} id={id} />
            )}
          </Suspense>
          <Notices />
        </div>
      </InternationalizationProvider>
    </Theme>
  );
}

createRoot(document.getElementById('root')).render(<App />);
