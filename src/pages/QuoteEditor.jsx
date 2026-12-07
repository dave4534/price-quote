import React, {useEffect, useRef, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Button} from '@astryxdesign/core/Button';
import {DateInput} from '@astryxdesign/core/DateInput';
import {Grid} from '@astryxdesign/core/Grid';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {formatDate, QUOTE_STATUS, quoteSections, whatsappLink} from '../../shared/model.js';
import {Confirm, HtmlPreview, Loading, Modal, PageHeader, Panel} from '../components/ui.jsx';
import {api, attempt, copy, download, navigate, useData} from '../lib/app.js';
import {emptyItem, QuoteSections} from './QuoteSections.jsx';
import {STATUS_COLOR} from './Quotes.jsx';
import {FileTextIcon} from '@phosphor-icons/react/dist/csr/FileText';
import {UserIcon} from '@phosphor-icons/react/dist/csr/User';

const blankTemplate = {
  name: '',
  title: '',
  items: [emptyItem],
  vatMode: 'none',
  vatRate: 18,
  requireSignature: true,
  validityDays: 7,
};

// Payment terms, about and the top line are no longer on the form (Tik-Tok has none of them);
// quotes that already hold them keep them, as sections of their own.
const fromSettings = (s) => ({
  ...blankTemplate,
  vatRate: s.vatRate,
  notes: s.defaultNotes || '',
  terms: s.defaultTerms || '',
});

/** The form always works on an explicit section list, so moving and renaming have something to change. */
const withSections = (record) => ({...record, sections: quoteSections(record)});

const Numeric = ({value, onChange, label}) => (
  <TextInput label={label} value={String(value ?? '')} onChange={(v) => /^\d*\.?\d*$/.test(v) && onChange(v)} />
);

function SendDialog({quote, onClose}) {
  const message = `שלום ${quote.customer?.name || ''}, מצורפת ${quote.title || 'הצעת מחיר'} מספר ${quote.number}. לצפייה וחתימה: ${quote.url}`;
  const sent = () => api(`v1/quotes/${quote.id}/mark-sent`, {method: 'POST'}).catch(() => {});
  return (
    <Modal isOpen onClose={onClose} title="שליחה ללקוח">
      <TextInput label="קישור לצפייה וחתימה" value={quote.url} onChange={() => {}} isReadOnly />
      <HStack gap={2} wrap="wrap">
        <Button
          label="שליחה ב־WhatsApp"
          variant="primary"
          href={whatsappLink(quote.customer?.phone, message)}
          target="_blank"
          onClick={sent}
        />
        <Button
          label="שליחה בדוא״ל"
          href={`mailto:${quote.customer?.email || ''}?subject=${encodeURIComponent(quote.title)}&body=${encodeURIComponent(message)}`}
          onClick={sent}
        />
        <Button
          label="העתקת קישור"
          onClick={() =>
            attempt(async () => {
              await copy(quote.url);
              await sent();
            })
          }
        />
        <Button label="פתיחת תצוגת לקוח" variant="ghost" href={quote.url} target="_blank" />
      </HStack>
      <Text type="supporting" color="secondary">
        ההודעה נפתחת באפליקציה שלכם ונשלחת רק כשאתם לוחצים שליחה.
      </Text>
    </Modal>
  );
}

const SPLIT_MIN = 25;
const SPLIT_MAX = 75;
const clampSplit = (value) => Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, value));

/** The form's share of the editor width, in percent, set by dragging the bar and remembered. */
function useSplit(ref) {
  const [value, setValue] = useState(() => clampSplit(Number(localStorage.getItem('editorSplit')) || 50));
  const [isDragging, setDragging] = useState(false);
  const save = (next) => {
    const clamped = clampSplit(next);
    setValue(clamped);
    localStorage.setItem('editorSplit', String(clamped));
  };
  // Right to left: the form is the right-hand column, so its width runs from the pointer to the right edge.
  const fromPointer = (event) => {
    const rect = ref.current.getBoundingClientRect();
    save(((rect.right - event.clientX - 26) / rect.width) * 100);
  };
  const handlers = {
    onPointerDown: (event) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    },
    onPointerMove: (event) => isDragging && fromPointer(event),
    onPointerUp: () => setDragging(false),
    onPointerCancel: () => setDragging(false),
    onKeyDown: (event) => {
      if (event.key === 'ArrowLeft') save(value + 2);
      else if (event.key === 'ArrowRight') save(value - 2);
      else if (event.key === 'Home') save(SPLIT_MIN);
      else if (event.key === 'End') save(SPLIT_MAX);
      else return;
      event.preventDefault();
    },
    onDoubleClick: () => save(50),
  };
  return {value, isDragging, handlers};
}

/** Edits a quote, or a template when `isTemplate` is set. */
export default function QuoteEditor({id, isTemplate = false}) {
  const kind = isTemplate ? 'templates' : 'quotes';
  const isNew = id === 'new';
  const record = useData(isNew ? null : `v1/${kind}/${id}`);
  const settings = useData('v1/settings');
  const contacts = useData(isTemplate ? null : 'v1/contacts');
  const [form, setForm] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState('');
  const [dialog, setDialog] = useState('');
  const [templateName, setTemplateName] = useState('');
  const editorRef = useRef(null);
  const split = useSplit(editorRef);

  // Seed the form from what it starts from: settings defaults for a new one, else the saved record.
  // Re-seeded (and marked clean) whenever a fresh copy loads, e.g. the reload after sending.
  // Adjusted during render, as React recommends, rather than copied over in an effect.
  const source = isNew ? settings.data : record.data;
  const [loaded, setLoaded] = useState(null);
  if (source && source !== loaded) {
    setLoaded(source);
    setForm(withSections(isNew ? fromSettings(source) : source));
    setDirty(false);
  }

  // Redraw the preview shortly after typing stops.
  useEffect(() => {
    if (!form) return undefined;
    let live = true;
    const timer = setTimeout(() => {
      api('v1/preview/quote', {method: 'POST', body: {...form, cards: true}}).then(
        (html) => live && setPreview(html),
        () => {},
      );
    }, 600);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [form]);

  useEffect(() => {
    const warn = (event) => dirty && event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (!form) return <Loading error={record.error || settings.error} />;

  const locked = Boolean(form.signature);
  const set = (key, value) => {
    setForm((f) => ({...f, [key]: value}));
    setDirty(true);
  };
  const setCustomer = (key, value) => set('customer', {...form.customer, [key]: value});
  const listPath = isTemplate ? '/templates' : '/quotes';

  const save = async () => {
    setBusy(true);
    const {signature, status, ...content} = form;
    const body = isTemplate ? content : {...content, status};
    const saved = await attempt(
      () => (isNew ? api(`v1/${kind}`, {method: 'POST', body}) : api(`v1/${kind}/${id}`, {method: 'PATCH', body})),
      isTemplate ? 'התבנית נשמרה' : 'ההצעה נשמרה',
    );
    setBusy(false);
    if (!saved) return false;
    setDirty(false);
    if (isNew) navigate(`/${kind}/${saved.id}`);
    else setForm(withSections(saved));
    return saved;
  };
  const saveIfNeeded = async () => (dirty && !locked ? save() : form);

  const exportPdf = async () => {
    const saved = await saveIfNeeded();
    if (!saved) return;
    setBusy(true);
    await attempt(() => download(`v1/quotes/${id}/pdf`, `quote-${saved.number}.pdf`));
    setBusy(false);
  };

  const chooseContact = (contactId) => {
    const contact = contacts.data?.find((c) => c.id === contactId);
    setForm((f) => ({
      ...f,
      contactId: contactId || '',
      customer: contact ? {name: contact.name, phone: contact.phone, email: contact.email, address: contact.address} : f.customer,
    }));
    setDirty(true);
  };

  return (
    <VStack gap={4}>
      <PageHeader
        title={isTemplate ? (isNew ? 'תבנית חדשה' : `תבנית: ${form.name}`) : isNew ? 'הצעה חדשה' : `הצעה #${form.number}`}
        subtitle={isTemplate ? 'כל מה שכאן ייכנס להצעה חדשה מהתבנית' : form.views ? `הלקוח צפה ${form.views} פעמים` : undefined}
      >
        {!isTemplate && <Badge variant={STATUS_COLOR[form.status]} label={QUOTE_STATUS[form.status]} />}
        <Button label="חזרה" variant="ghost" onClick={() => (dirty && !locked ? setDialog('leave') : navigate(listPath))} />
        {!isNew && <Button label="מחיקה" variant="ghost" onClick={() => setDialog('delete')} />}
        {!isNew && !isTemplate && (
          <>
            <Button
              label="שכפול"
              onClick={async () => {
                const q = await attempt(() => api(`v1/quotes/${id}/duplicate`, {method: 'POST'}), 'נוצר העתק');
                if (q) navigate(`/quotes/${q.id}`);
              }}
            />
            <Button
              label="שמירה כתבנית"
              onClick={() => {
                setTemplateName(form.title);
                setDialog('template');
              }}
            />
            <Button label="ייצוא PDF" isLoading={busy} onClick={exportPdf} />
            <Button label="שליחה ללקוח" onClick={async () => (await saveIfNeeded()) && setDialog('send')} />
          </>
        )}
        {isTemplate && !isNew && (
          <Button
            label="הצעה מתבנית"
            onClick={async () => {
              const q = await attempt(() => api('v1/quotes', {method: 'POST', body: {templateId: id}}));
              if (q) navigate(`/quotes/${q.id}`);
            }}
          />
        )}
        {!locked && <Button label="שמירה" variant="primary" isLoading={busy} onClick={save} />}
      </PageHeader>

      {locked && (
        <Banner
          status="success"
          title={`ההצעה נחתמה על ידי ${form.signature.name} בתאריך ${formatDate(form.signature.at)}`}
          description="הצעה חתומה נעולה לעריכה. כדי לשנות, שכפלו אותה."
        />
      )}

      <div className="editor" ref={editorRef} style={{'--editor-split': `${split.value}%`}} data-dragging={split.isDragging}>
        <fieldset className="plain" disabled={locked}>
          <VStack gap={4}>
            <Panel title="פרטי ההצעה" icon={FileTextIcon}>
              <Grid columns={{minWidth: 220}} gap={3}>
                {isTemplate && <TextInput label="שם התבנית" value={form.name || ''} onChange={(v) => set('name', v)} isRequired />}
                <TextInput label="כותרת ההצעה" value={form.title || ''} onChange={(v) => set('title', v)} />
                <Numeric label="תוקף בימים" value={form.validityDays} onChange={(v) => set('validityDays', v)} />
                {!isTemplate && (
                  <>
                    <DateInput label="תאריך" value={form.date || undefined} onChange={(v) => set('date', v || '')} />
                    <DateInput label="בתוקף עד" hasClear value={form.expiry || undefined} onChange={(v) => set('expiry', v || '')} />
                    <DateInput
                      label="תאריך הגעה"
                      hasClear
                      value={form.arrivalDate || undefined}
                      onChange={(v) => set('arrivalDate', v || '')}
                    />
                    <TextInput
                      label="שעת הגעה"
                      placeholder="09:00"
                      value={form.arrivalTime || ''}
                      onChange={(v) => set('arrivalTime', v)}
                    />
                    <Selector
                      label="סטטוס"
                      value={form.status}
                      onChange={(v) => set('status', v)}
                      options={Object.entries(QUOTE_STATUS)
                        .filter(([k]) => k !== 'signed' || form.status === 'signed')
                        .map(([value, label]) => ({value, label}))}
                    />
                  </>
                )}
              </Grid>
              <Switch label="הלקוח חותם דיגיטלית" value={form.requireSignature !== false} onChange={(v) => set('requireSignature', v)} />
            </Panel>

            {!isTemplate && (
              <Panel title="לקוח" icon={UserIcon}>
                <Selector
                  label="בחירה מאנשי הקשר"
                  hasSearch
                  value={form.contactId || ''}
                  onChange={chooseContact}
                  options={[
                    {value: '', label: 'ללא איש קשר שמור'},
                    ...(contacts.data || []).map((c) => ({value: c.id, label: [c.name, c.phone].filter(Boolean).join(' · ')})),
                  ]}
                />
                <Grid columns={{minWidth: 220}} gap={3}>
                  <TextInput label="שם" value={form.customer?.name || ''} onChange={(v) => setCustomer('name', v)} />
                  <TextInput label="טלפון" type="tel" value={form.customer?.phone || ''} onChange={(v) => setCustomer('phone', v)} />
                  <TextInput label="דוא״ל" type="email" value={form.customer?.email || ''} onChange={(v) => setCustomer('email', v)} />
                  <TextInput label="כתובת" value={form.customer?.address || ''} onChange={(v) => setCustomer('address', v)} />
                </Grid>
              </Panel>
            )}

            <QuoteSections form={form} set={set} locked={locked} />
          </VStack>
        </fieldset>

        {/* The bar between the form and the preview: drag it, or focus it and use the arrow keys. */}
        <div
          className="splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label="רוחב הטופס והתצוגה המקדימה"
          aria-valuemin={SPLIT_MIN}
          aria-valuemax={SPLIT_MAX}
          aria-valuenow={Math.round(split.value)}
          tabIndex={0}
          data-dragging={split.isDragging}
          {...split.handlers}
        />

        <VStack gap={3}>{preview ? <HtmlPreview title="תצוגה מקדימה של ה־PDF" html={preview} /> : <Loading />}</VStack>
      </div>

      {dialog === 'send' && (
        <SendDialog
          quote={form}
          onClose={() => {
            setDialog('');
            record.reload();
          }}
        />
      )}
      <Modal
        isOpen={dialog === 'template'}
        onClose={() => setDialog('')}
        title="שמירה כתבנית"
        footer={
          <Button
            label="שמירת תבנית"
            variant="primary"
            onClick={async () => {
              if (
                (await saveIfNeeded()) &&
                (await attempt(() => api(`v1/quotes/${id}/save-as-template`, {method: 'POST', body: {name: templateName}}), 'התבנית נשמרה'))
              )
                setDialog('');
            }}
          />
        }
      >
        <TextInput label="שם התבנית" value={templateName} onChange={setTemplateName} />
      </Modal>
      <Confirm
        question={dialog === 'delete' ? 'למחוק לצמיתות? לא ניתן לשחזר.' : ''}
        onClose={() => setDialog('')}
        onConfirm={async () => {
          if (await attempt(() => api(`v1/${kind}/${id}`, {method: 'DELETE'}), 'נמחק')) navigate(listPath);
        }}
      />
      <Confirm
        question={dialog === 'leave' ? 'יש שינויים שלא נשמרו. לצאת בלי לשמור?' : ''}
        confirmLabel="יציאה"
        onClose={() => setDialog('')}
        onConfirm={() => navigate(listPath)}
      />
    </VStack>
  );
}
