import React, {useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Selector} from '@astryxdesign/core/Selector';
import {Table} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Confirm, Loading, Modal, PageHeader, Panel} from '../components/ui.jsx';
import {api, attempt, notify, useData} from '../lib/app.js';
import {KeyIcon} from '@phosphor-icons/react/dist/csr/Key';

const ROLES = [
  {value: 'member', label: 'צוות'},
  {value: 'admin', label: 'מנהל'},
];
const when = (iso) =>
  iso ? new Intl.DateTimeFormat('he-IL', {dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Jerusalem'}).format(new Date(iso)) : '—';

/** Shows a one-time invite link to copy and send (WhatsApp or email). */
function InviteLink({link, name, onClose}) {
  const message = `שלום${name ? ` ${name}` : ''}, הוזמנת ל־QuoteDesk. לפתיחת החשבון: ${link}`;
  return (
    <Modal
      isOpen
      onClose={onClose}
      title="קישור הזמנה"
      footer={
        <>
          <Button
            label="שליחה בוואטסאפ"
            onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener')}
          />
          <Button
            label="העתקת הקישור"
            variant="primary"
            onClick={async () => {
              await navigator.clipboard.writeText(link);
              notify('הקישור הועתק');
            }}
          />
        </>
      }
    >
      <Text>שלחו את הקישור הזה לאדם עצמו. הוא תקף ל־7 ימים ועובד פעם אחת. דרכו בוחרים סיסמה (או Google) ומחברים אפליקציית אימות.</Text>
      <TextInput label="קישור" value={link} onChange={() => {}} isReadOnly controlStyle={{direction: 'ltr'}} />
    </Modal>
  );
}

export default function Users({me}) {
  const users = useData('v1/users');
  const [form, setForm] = useState(null);
  const [invite, setInvite] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [codes, setCodes] = useState(null);
  const [code, setCode] = useState('');

  const create = async () => {
    const created = await attempt(() => api('v1/users', {method: 'POST', body: form}));
    if (!created) return;
    setForm(null);
    setInvite({link: created.inviteUrl, name: created.name});
    users.reload();
  };

  const run = async () => {
    const {user, kind} = confirm;
    setConfirm(null);
    if (kind === 'remove') {
      await attempt(() => api(`v1/users/${user.id}`, {method: 'DELETE'}), 'המשתמש הוסר');
    } else {
      const reset = await attempt(() => api(`v1/users/${user.id}/reset`, {method: 'POST'}));
      if (reset) setInvite({link: reset.inviteUrl, name: reset.name});
    }
    users.reload();
  };

  const setRole = async (user, role) => {
    await attempt(() => api(`v1/users/${user.id}`, {method: 'PATCH', body: {role}}), 'התפקיד עודכן');
    users.reload();
  };

  const newCodes = async () => {
    const result = await attempt(() => api('auth/backup-codes', {method: 'POST', body: {code}}));
    if (result) setCodes(result.backupCodes);
    setCode('');
  };

  const columns = [
    {key: 'name', header: 'שם', renderCell: (u) => u.name || '—'},
    {key: 'email', header: 'דוא״ל', renderCell: (u) => <bdi>{u.email}</bdi>},
    {
      key: 'role',
      header: 'תפקיד',
      renderCell: (u) => (
        <Selector label="תפקיד" isLabelHidden size="sm" value={u.role} options={ROLES} onChange={(role) => setRole(u, role)} />
      ),
    },
    {
      key: 'status',
      header: 'מצב',
      renderCell: (u) => (
        <Badge label={u.status === 'active' ? 'פעיל' : 'ממתין להצטרפות'} variant={u.status === 'active' ? 'success' : 'warning'} />
      ),
    },
    {key: 'lastSignInAt', header: 'כניסה אחרונה', renderCell: (u) => when(u.lastSignInAt)},
    {
      key: 'actions',
      header: 'פעולות',
      renderCell: (u) => (
        <HStack gap={1}>
          <Button
            label={u.status === 'active' ? 'איפוס כניסה' : 'קישור חדש'}
            size="sm"
            onClick={() => setConfirm({user: u, kind: 'reset'})}
          />
          {u.id !== me.id && <Button label="הסרה" size="sm" variant="ghost" onClick={() => setConfirm({user: u, kind: 'remove'})} />}
        </HStack>
      ),
    },
  ];

  return (
    <VStack gap={5}>
      <PageHeader title="משתמשים" subtitle="מי יכול להיכנס ל־QuoteDesk. כל אחד נכנס עם דוא״ל וסיסמה או Google, ועם קוד מאפליקציית אימות.">
        <Button label="הזמנת משתמש" variant="primary" onClick={() => setForm({name: '', email: '', role: 'member'})} />
      </PageHeader>
      {!users.data ? (
        <Loading error={users.error} />
      ) : (
        <Card padding={4}>
          <VStack className="scroll-x">
            <Table data={users.data} columns={columns} idKey="id" emptyState={<Text>אין משתמשים.</Text>} />
          </VStack>
        </Card>
      )}
      <Panel title="קודי הגיבוי שלי" icon={KeyIcon}>
        <Text color="secondary">אם איבדתם את קודי הגיבוי, צרו חדשים. הקודים הישנים יפסיקו לעבוד.</Text>
        <HStack gap={2} vAlign="end" wrap="wrap">
          <TextInput
            label="קוד מאפליקציית האימות"
            value={code}
            onChange={setCode}
            inputMode="numeric"
            autoComplete="one-time-code"
            onEnter={newCodes}
          />
          <Button label="יצירת קודים חדשים" isDisabled={code.replace(/\D/g, '').length !== 6} onClick={newCodes} />
        </HStack>
      </Panel>
      {form && (
        <Modal
          isOpen
          onClose={() => setForm(null)}
          title="הזמנת משתמש"
          footer={
            <>
              <Button label="ביטול" onClick={() => setForm(null)} />
              <Button label="יצירת קישור הזמנה" variant="primary" isDisabled={!form.email.includes('@')} onClick={create} />
            </>
          }
        >
          <TextInput label="שם" value={form.name} onChange={(name) => setForm({...form, name})} />
          <TextInput
            label="דוא״ל (אם יש לו Google, אותו דוא״ל של Google)"
            type="email"
            value={form.email}
            onChange={(email) => setForm({...form, email})}
            isRequired
          />
          <Selector label="תפקיד" value={form.role} onChange={(role) => setForm({...form, role})} options={ROLES} />
          <Text type="supporting" color="secondary">
            מנהל יכול גם להזמין, לאפס ולהסיר משתמשים.
          </Text>
        </Modal>
      )}
      {invite && <InviteLink link={invite.link} name={invite.name} onClose={() => setInvite(null)} />}
      {codes && (
        <Modal
          isOpen
          onClose={() => setCodes(null)}
          title="קודי גיבוי חדשים"
          footer={
            <Button
              label="העתקה"
              variant="primary"
              onClick={async () => {
                await navigator.clipboard.writeText(codes.join('\n'));
                notify('הקודים הועתקו');
              }}
            />
          }
        >
          <Banner status="warning" title="שמרו אותם עכשיו. הם לא יוצגו שוב." />
          <pre className="backup-codes" dir="ltr">
            {codes.join('\n')}
          </pre>
        </Modal>
      )}
      <Confirm
        question={
          confirm
            ? confirm.kind === 'remove'
              ? `להסיר את ${confirm.user.name || confirm.user.email}? הוא ינותק מיד.`
              : `לאפס את הכניסה של ${confirm.user.name || confirm.user.email}? הסיסמה ואפליקציית האימות יימחקו, הוא ינותק מכל המכשירים ויקבל קישור הזמנה חדש.`
            : ''
        }
        confirmLabel={confirm?.kind === 'remove' ? 'הסרה' : 'איפוס'}
        onClose={() => setConfirm(null)}
        onConfirm={run}
      />
    </VStack>
  );
}
