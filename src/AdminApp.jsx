import React, {Suspense, lazy, useEffect, useState} from 'react';
import {AppShell} from '@astryxdesign/core/AppShell';
import {SideNav, SideNavHeading, SideNavItem, SideNavSection} from '@astryxdesign/core/SideNav';
import {CodeIcon} from '@phosphor-icons/react/dist/csr/Code';
import {CreditCardIcon} from '@phosphor-icons/react/dist/csr/CreditCard';
import {FileTextIcon} from '@phosphor-icons/react/dist/csr/FileText';
import {FilesIcon} from '@phosphor-icons/react/dist/csr/Files';
import {GearSixIcon} from '@phosphor-icons/react/dist/csr/GearSix';
import {IdentificationCardIcon} from '@phosphor-icons/react/dist/csr/IdentificationCard';
import {NotePencilIcon} from '@phosphor-icons/react/dist/csr/NotePencil';
import {UsersIcon} from '@phosphor-icons/react/dist/csr/Users';
import {UsersThreeIcon} from '@phosphor-icons/react/dist/csr/UsersThree';
import {Loading, PageColumn} from './components/ui.jsx';
import UserMenu from './components/UserMenu.jsx';
import {api, attempt, navigate} from './lib/app.js';
import {CodeStep, EnrollStep, FirstAdmin, SignIn} from './pages/Auth.jsx';

// Each admin page is its own chunk, loaded the first time it is opened.
const named = (load, name) => lazy(() => load().then((module) => ({default: module[name]})));
const ApiDocs = lazy(() => import('./pages/ApiDocs.jsx'));
const Cards = lazy(() => import('./pages/Cards.jsx'));
const CardEditor = named(() => import('./pages/Cards.jsx'), 'CardEditor');
const Contacts = lazy(() => import('./pages/Contacts.jsx'));
const Documents = lazy(() => import('./pages/Documents.jsx'));
const DocumentEditor = named(() => import('./pages/Documents.jsx'), 'DocumentEditor');
const Payments = lazy(() => import('./pages/Payments.jsx'));
const QuoteEditor = lazy(() => import('./pages/QuoteEditor.jsx'));
const Quotes = lazy(() => import('./pages/Quotes.jsx'));
const Settings = lazy(() => import('./pages/Settings.jsx'));
const Templates = lazy(() => import('./pages/Templates.jsx'));
const Users = lazy(() => import('./pages/Users.jsx'));

const NAV = [
  ['quotes', 'הצעות מחיר', FileTextIcon],
  ['templates', 'תבניות', FilesIcon],
  ['contacts', 'אנשי קשר', UsersIcon],
  ['documents', 'מסמכים לחתימה', NotePencilIcon],
  ['cards', 'כרטיס ביקור', IdentificationCardIcon],
  ['payments', 'קבלת תשלומים', CreditCardIcon],
  ['api-docs', 'API ותיעוד', CodeIcon],
  ['settings', 'הגדרות', GearSixIcon],
];
const ADMIN_NAV = [['users', 'משתמשים', UsersThreeIcon]];

function Screen({section, id, me}) {
  if (section === 'users') return <Users me={me} />;
  if (section === 'quotes') return id ? <QuoteEditor key={id} id={id} /> : <Quotes />;
  if (section === 'templates') return id ? <QuoteEditor key={id} id={id} isTemplate /> : <Templates />;
  if (section === 'contacts') return <Contacts />;
  if (section === 'documents') return id ? <DocumentEditor key={id} id={id} /> : <Documents />;
  if (section === 'cards') return id ? <CardEditor key={id} id={id} /> : <Cards />;
  if (section === 'payments') return <Payments />;
  if (section === 'api-docs') return <ApiDocs />;
  if (section === 'settings') return <Settings />;
  return <Quotes />;
}

export default function Admin({section, id}) {
  const [me, setMe] = useState(null);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const refresh = () => api('auth/me').then(setMe, () => setMe({state: 'signed-out'}));
  useEffect(() => {
    refresh();
    const out = () => refresh();
    window.addEventListener('signed-out', out);
    return () => window.removeEventListener('signed-out', out);
  }, []);
  const restart = async () => {
    await api('auth/logout', {method: 'POST'}).catch(() => {});
    refresh();
  };
  if (!me) return <Loading />;
  if (me.state === 'signed-out') return <SignIn me={me} onNext={refresh} />;
  if (me.state === 'totp') return <CodeStep me={me} onDone={refresh} onCancel={restart} />;
  if (me.state === 'enroll') return <EnrollStep onDone={refresh} onCancel={restart} />;
  if (me.legacy) return <FirstAdmin />;

  const isAdmin = me.user?.role === 'admin';
  const items = isAdmin ? [...NAV, ...ADMIN_NAV] : NAV;
  const current = items.some(([key]) => key === section) ? section : 'quotes';
  const nav = (
    <SideNav
      collapsible={{isCollapsed, onCollapsedChange: setIsCollapsed}}
      header={<SideNavHeading heading="QuoteDesk" subheading="ניהול העסק" />}
      footer={me.user && (
        <UserMenu
          user={me.user}
          isCollapsed={isCollapsed}
          onChanged={refresh}
          onSignOut={async () => { await attempt(() => api('auth/logout', {method: 'POST'})); refresh(); }}
        />
      )}
    >
      <SideNavSection title="ניהול" isHeaderHidden>
        {items.map(([key, label, icon]) => (
          <SideNavItem key={key} label={label} icon={icon} isSelected={current === key} href={`/${key}`} onClick={(event) => { if (event.metaKey || event.ctrlKey) return; event.preventDefault(); navigate(`/${key}`); }} />
        ))}
      </SideNavSection>
    </SideNav>
  );
  return (
    <AppShell height="auto" variant="wash" contentPadding={6} sideNav={nav}>
      <PageColumn maxWidth={id && (current === 'quotes' || current === 'templates') ? '100%' : '84rem'}><Suspense fallback={<Loading />}><Screen section={current} id={id} me={me.user} /></Suspense></PageColumn>
    </AppShell>
  );
}
