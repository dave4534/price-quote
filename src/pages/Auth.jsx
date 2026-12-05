import React, {useEffect, useState} from 'react';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {CheckboxInput} from '@astryxdesign/core/CheckboxInput';
import {Divider} from '@astryxdesign/core/Divider';
import {HStack} from '@astryxdesign/core/Layout';
import {Heading, Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Icon} from '@astryxdesign/core/Icon';
import {GoogleLogoIcon} from '@phosphor-icons/react/dist/csr/GoogleLogo';
import {Loading, PageColumn} from '../components/ui.jsx';
import {api, attempt, navigate, notify} from '../lib/app.js';

function Frame({title, subtitle, children}) {
  return (
    <PageColumn maxWidth="28rem" gap={3} padding={4}>
      <Heading level={1}>{title}</Heading>
      {subtitle && <Text color="secondary">{subtitle}</Text>}
      {children}
    </PageColumn>
  );
}

const GoogleButton = ({label = 'כניסה עם Google'}) => (
  <Button
    label={label}
    size="lg"
    icon={<Icon icon={GoogleLogoIcon} />}
    onClick={() => {
      window.location.href = '/api/auth/google';
    }}
  />
);

/** Email and password, or Google. While no accounts exist, the old shared password. */
export function SignIn({me, onNext}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error] = useState(() => new URLSearchParams(window.location.search).get('signin_error') || '');
  useEffect(() => {
    if (error) window.history.replaceState({}, '', window.location.pathname);
  }, [error]);

  const submit = async () => {
    const result = await attempt(() => api('auth/login', {method: 'POST', body: me.legacyLogin ? {password} : {email, password}}));
    if (result) onNext(result.state);
  };

  if (me.legacyLogin) {
    return (
      <Frame title="QuoteDesk" subtitle="כניסה לניהול העסק">
        <TextInput label="סיסמה" type="password" value={password} onChange={setPassword} onEnter={submit} />
        <Button label="כניסה" variant="primary" size="lg" onClick={submit} />
      </Frame>
    );
  }
  return (
    <Frame title="QuoteDesk" subtitle="כניסה לניהול העסק">
      {error && <Banner status="error" title={error} />}
      {me.google && <GoogleButton />}
      {me.google && <Divider label="או" />}
      <TextInput label="דוא״ל" type="email" value={email} onChange={setEmail} autoComplete="email" inputMode="email" autoCapitalize="off" />
      <TextInput label="סיסמה" type="password" value={password} onChange={setPassword} onEnter={submit} autoComplete="current-password" />
      <Button label="כניסה" variant="primary" size="lg" isDisabled={!email || !password} onClick={submit} />
      <Text type="supporting" color="secondary">
        שכחתם סיסמה או החלפתם טלפון? בקשו ממנהל המערכת קישור כניסה חדש.
      </Text>
    </Frame>
  );
}

/** Second step: the 6-digit code from the authenticator app, or a backup code. */
export function CodeStep({me, onDone, onCancel}) {
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [useBackup, setUseBackup] = useState(false);
  const submit = async () => {
    const result = await attempt(() => api('auth/totp', {method: 'POST', body: {code, remember}}));
    if (!result) return;
    if (useBackup) notify(`נשארו ${result.backupCodesLeft} קודי גיבוי`);
    onDone();
  };
  return (
    <Frame
      title="אימות דו־שלבי"
      subtitle={
        useBackup ? 'הקלידו אחד מקודי הגיבוי ששמרתם.' : `פתחו את אפליקציית האימות והקלידו את הקוד בן 6 הספרות של QuoteDesk (${me.email}).`
      }
    >
      <TextInput
        label={useBackup ? 'קוד גיבוי' : 'קוד אימות'}
        value={code}
        onChange={setCode}
        onEnter={submit}
        inputMode={useBackup ? 'text' : 'numeric'}
        autoComplete="one-time-code"
        hasAutoFocus
      />
      <CheckboxInput label="לזכור את המכשיר הזה ל־30 יום" value={remember} onChange={setRemember} />
      <Button label="אישור" variant="primary" size="lg" isDisabled={!code.trim()} onClick={submit} />
      <HStack gap={2} wrap="wrap">
        <Button
          label={useBackup ? 'שימוש בקוד מהאפליקציה' : 'אין לי גישה לטלפון'}
          variant="ghost"
          onClick={() => {
            setUseBackup(!useBackup);
            setCode('');
          }}
        />
        <Button label="חזרה" variant="ghost" onClick={onCancel} />
      </HStack>
    </Frame>
  );
}

function BackupCodes({codes, onDone}) {
  const [saved, setSaved] = useState(false);
  const text = codes.join('\n');
  const download = () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`QuoteDesk backup codes\n\n${text}\n`], {type: 'text/plain'}));
    link.download = 'quotedesk-backup-codes.txt';
    link.click();
  };
  return (
    <Frame title="קודי גיבוי" subtitle="אם הטלפון יאבד, כל קוד כאן מכניס פעם אחת במקום קוד מהאפליקציה. שמרו אותם במקום בטוח.">
      <pre className="backup-codes" dir="ltr">
        {text}
      </pre>
      <HStack gap={2} wrap="wrap">
        <Button
          label="העתקה"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            notify('הקודים הועתקו');
          }}
        />
        <Button label="הורדה כקובץ" onClick={download} />
      </HStack>
      <CheckboxInput label="שמרתי את הקודים" value={saved} onChange={setSaved} />
      <Button label="כניסה ל־QuoteDesk" variant="primary" size="lg" isDisabled={!saved} onClick={onDone} />
    </Frame>
  );
}

/** First sign-in: connect an authenticator app, then show backup codes once. */
export function EnrollStep({onDone, onCancel}) {
  const [setup, setSetup] = useState(null);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [remember, setRemember] = useState(true);
  const [codes, setCodes] = useState(null);
  useEffect(() => {
    api('auth/enroll/start', {method: 'POST'}).then(setSetup, (e) => setError(e.message));
  }, []);
  const submit = async () => {
    const result = await attempt(() => api('auth/enroll/finish', {method: 'POST', body: {code, remember}}));
    if (result) setCodes(result.backupCodes);
  };
  if (codes) return <BackupCodes codes={codes} onDone={onDone} />;
  if (!setup)
    return error ? (
      <Frame title="הגדרת אימות דו־שלבי">
        <Banner status="error" title={error} />
        <Button label="חזרה לכניסה" onClick={onCancel} />
      </Frame>
    ) : (
      <Loading />
    );
  return (
    <Frame title="הגדרת אימות דו־שלבי" subtitle="פעם אחת בלבד, כשתי דקות. מכאן והלאה כל כניסה תבקש קוד מהטלפון.">
      <Text weight="semibold">1. התקינו בטלפון את Google Authenticator (חינם, ב־App Store או ב־Google Play).</Text>
      <Text weight="semibold">2. באפליקציה לחצו על + ואז ״סריקת קוד QR״, וסרקו:</Text>
      <img className="qr" src={setup.qr} alt="קוד QR לחיבור אפליקציית האימות" width={220} height={220} />
      <Text type="supporting" color="secondary">
        לא מצליחים לסרוק? בחרו ״הזנת מפתח הגדרה״ והקלידו: <bdi dir="ltr">{setup.secret}</bdi>
      </Text>
      <Text weight="semibold">3. הקלידו את הקוד בן 6 הספרות שמופיע באפליקציה:</Text>
      <TextInput label="קוד אימות" value={code} onChange={setCode} onEnter={submit} inputMode="numeric" autoComplete="one-time-code" />
      <CheckboxInput label="לזכור את המכשיר הזה ל־30 יום" value={remember} onChange={setRemember} />
      <Button label="אישור" variant="primary" size="lg" isDisabled={code.replace(/\D/g, '').length !== 6} onClick={submit} />
      <Button label="חזרה" variant="ghost" onClick={onCancel} />
    </Frame>
  );
}

/** Invite link: choose a password (or use Google), then continue to the authenticator setup. */
export function AcceptInvite({token}) {
  const [invite, setInvite] = useState(null);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  useEffect(() => {
    api(`auth/invite/${encodeURIComponent(token)}`).then(
      (data) => {
        setInvite(data);
        setName(data.name);
      },
      (e) => setError(e.message),
    );
  }, [token]);
  const submit = async () => {
    const ok = await attempt(() => api(`auth/invite/${encodeURIComponent(token)}`, {method: 'POST', body: {password, name}}));
    if (ok) navigate('/');
  };
  if (error)
    return (
      <Frame title="הזמנה ל־QuoteDesk">
        <Banner status="error" title="הקישור פג תוקף או כבר נוצל. בקשו קישור חדש ממנהל המערכת." />
      </Frame>
    );
  if (!invite) return <Loading />;
  const mismatch = repeat && password !== repeat;
  return (
    <Frame title="ברוכים הבאים ל־QuoteDesk" subtitle={`יצירת חשבון עבור ${invite.email}`}>
      {invite.google && <GoogleButton label="המשך עם Google" />}
      {invite.google && (
        <Text type="supporting" color="secondary">
          רק אם {invite.email} הוא חשבון Google. אחרת בחרו סיסמה:
        </Text>
      )}
      {invite.google && <Divider label="או" />}
      <TextInput label="שם" value={name} onChange={setName} />
      <TextInput label="סיסמה (8 תווים לפחות)" type="password" value={password} onChange={setPassword} autoComplete="new-password" />
      <TextInput
        label="הסיסמה שוב"
        type="password"
        value={repeat}
        onChange={setRepeat}
        onEnter={submit}
        autoComplete="new-password"
        status={mismatch ? {type: 'error', message: 'הסיסמאות לא זהות'} : undefined}
      />
      <Button label="המשך" variant="primary" size="lg" isDisabled={password.length < 8 || password !== repeat} onClick={submit} />
    </Frame>
  );
}

/** Signed in with the old shared password and no accounts yet: create the first admin. */
export function FirstAdmin() {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const submit = async () => {
    const result = await attempt(() => api('auth/setup', {method: 'POST', body: {email, name}}));
    if (result) window.location.href = new URL(result.inviteUrl).pathname;
  };
  return (
    <Frame
      title="יצירת חשבון מנהל"
      subtitle="QuoteDesk עובר מסיסמה משותפת לחשבון אישי לכל אחד, עם אימות דו־שלבי. צרו קודם את חשבון המנהל שלכם, ואז הזמינו את שאר הצוות מעמוד ״משתמשים״."
    >
      <Banner status="warning" title="מרגע יצירת החשבון הסיסמה המשותפת מפסיקה לעבוד." />
      <TextInput label="שם" value={name} onChange={setName} />
      <TextInput label="דוא״ל" type="email" value={email} onChange={setEmail} onEnter={submit} />
      <Button label="יצירת חשבון" variant="primary" size="lg" isDisabled={!email.includes('@')} onClick={submit} />
    </Frame>
  );
}
