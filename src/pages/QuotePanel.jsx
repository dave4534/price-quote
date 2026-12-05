import React, {useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {Drawer, DrawerHeader} from '@astryxdesign/core/Drawer';
import {EmptyState} from '@astryxdesign/core/EmptyState';
import {HStack, Layout, LayoutContent, VStack} from '@astryxdesign/core/Layout';
import {Tab, TabList} from '@astryxdesign/core/TabList';
import {Table} from '@astryxdesign/core/Table';
import {Heading, Text} from '@astryxdesign/core/Text';
import {Icon} from '@astryxdesign/core/Icon';
import {PencilSimpleIcon} from '@phosphor-icons/react/dist/csr/PencilSimple';
import {RobotIcon} from '@phosphor-icons/react/dist/csr/Robot';
import {UserIcon} from '@phosphor-icons/react/dist/csr/User';
import {formatDate, money, QUOTE_STATUS} from '../../shared/model.js';
import {HtmlPreview, Loading} from '../components/ui.jsx';
import {api, attempt, navigate, useData} from '../lib/app.js';
import {STATUS_COLOR} from './Quotes.jsx';

const TRIGGER = {
  call: 'נוצרה משיחה',
  call_rerun: 'הרצה חוזרת על אותה שיחה',
  call_update: 'עודכנה משיחה נוספת',
  resend: 'נשלחה שוב',
  manual: 'עריכה ידנית',
};

const PROVIDER = {telegram: 'טלגרם', meta: 'וואטסאפ (Meta)', twilio: 'וואטסאפ (Twilio)', callmebot: 'וואטסאפ (CallMeBot)'};

const when = (iso) =>
  new Intl.DateTimeFormat('he-IL', {
    timeZone: 'Asia/Jerusalem',
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));

/** Left-hand panel over a backdrop: the quote itself, and its AI decision history. Internal only. */
export default function QuotePanel({quote, onClose, onChange}) {
  return (
    <Drawer isOpen={Boolean(quote)} onOpenChange={(open) => !open && onClose()} label="פרטי הצעת המחיר" side="end" width="60vw" padding={0}>
      {/* Keyed on the quote, so opening another quote starts again on its first tab. */}
      {quote && <QuoteDetails key={quote.id} quote={quote} onClose={onClose} onChange={onChange} />}
    </Drawer>
  );
}

function QuoteDetails({quote, onClose, onChange}) {
  const [tab, setTab] = useState('quote');
  return (
    <Layout
      header={
        <VStack gap={3} padding={4}>
          <DrawerHeader
            title={`הצעת מחיר #${quote.number}`}
            subtitle={[quote.customer?.name, quote.title].filter(Boolean).join(' · ')}
            endContent={<Badge variant={STATUS_COLOR[quote.status]} label={QUOTE_STATUS[quote.status]} />}
            onOpenChange={onClose}
          />
          <TabList value={tab} onChange={setTab} hasDivider>
            <Tab value="quote" label="הצעת מחיר" />
            <Tab
              value="history"
              label="היסטוריית החלטות AI"
              endContent={quote.openFlags ? <Badge variant="warning" label={String(quote.openFlags)} /> : null}
            />
          </TabList>
        </VStack>
      }
      content={
        <LayoutContent>
          <VStack gap={4} padding={4}>
            {tab === 'quote' ? <QuoteTab quote={quote} /> : <HistoryTab quote={quote} onChange={onChange} />}
          </VStack>
        </LayoutContent>
      }
    />
  );
}

function QuoteTab({quote}) {
  const html = useData(`v1/quotes/${quote.id}/html`);
  return (
    <VStack gap={3}>
      <HStack gap={2} wrap="wrap">
        <Button
          label="עריכת ההצעה"
          variant="primary"
          icon={<Icon icon={PencilSimpleIcon} />}
          onClick={() => navigate(`/quotes/${quote.id}`)}
        />
        <Text color="secondary">{`${formatDate(quote.date)} · ${money(quote.totals.total)}`}</Text>
      </HStack>
      {html.data ? <HtmlPreview html={html.data} title={`הצעת מחיר ${quote.number}`} /> : <Loading error={html.error} />}
    </VStack>
  );
}

function HistoryTab({quote, onChange}) {
  const runs = useData(`v1/quotes/${quote.id}/runs`);
  if (!runs.data) return <Loading error={runs.error} />;
  if (!runs.data.length) {
    return (
      <EmptyState
        title="אין עדיין היסטוריית החלטות"
        description="הצעה שנוצרת אוטומטית משיחה תציג כאן כל החלטה שה-AI קיבל: איזו תבנית נבחרה ולמה, מאיפה הגיע כל מחיר ומה צריך לבדוק."
      />
    );
  }
  // Newest first; the latest run is open, older runs are collapsed.
  const ordered = [...runs.data].reverse();
  const setFlag = async (run, index, status) => {
    const saved = await attempt(() => api(`v1/quotes/${quote.id}/runs/${run.id}/flags/${index}`, {method: 'PATCH', body: {status}}));
    if (saved) {
      await runs.reload();
      onChange?.();
    }
  };
  return (
    <VStack gap={3}>
      <Text type="supporting">פנימי בלבד. הלקוח לא רואה את המידע הזה.</Text>
      {ordered.map((run, i) => (
        <Card key={run.id} padding={3}>
          <Collapsible defaultIsOpen={i === 0} trigger={<RunTitle run={run} number={runs.data.length - i} />}>
            <RunDetails run={run} onFlag={(index, status) => setFlag(run, index, status)} />
          </Collapsible>
        </Card>
      ))}
    </VStack>
  );
}

function RunTitle({run, number}) {
  const open = run.flags.filter((f) => f.status === 'open').length;
  return (
    <HStack gap={2} vAlign="center" wrap="wrap">
      {run.actor === 'person' ? <Icon icon={UserIcon} size="md" /> : <Icon icon={RobotIcon} size="md" />}
      <VStack gap={0.5}>
        <Text weight="semibold">{`הרצה ${number} · ${TRIGGER[run.trigger] || run.trigger}`}</Text>
        <Text type="supporting">{[when(run.at), run.summary].filter(Boolean).join(' · ')}</Text>
      </VStack>
      {open > 0 && <Badge variant="warning" label={`${open} לבדיקה`} />}
    </HStack>
  );
}

const Section = ({title, children}) => (
  <VStack gap={1}>
    <Heading level={3}>
      <Text weight="semibold">{title}</Text>
    </Heading>
    {children}
  </VStack>
);

function RunDetails({run, onFlag}) {
  const priceColumns = [
    {key: 'description', header: 'שורה', renderCell: (r) => r.description},
    {key: 'qty', header: 'כמות', renderCell: (r) => r.qty},
    {key: 'price', header: 'מחיר', renderCell: (r) => money(r.price)},
    {key: 'decision', header: 'מאיפה המחיר', renderCell: (r) => <Text type="supporting">{r.decision}</Text>},
  ];
  return (
    <VStack gap={4} padding={2}>
      {run.calls.length > 0 && (
        <Section title="שיחות שנקראו">
          {run.calls.map((c) => (
            <Text key={c.id}>{`${c.id} · ${formatDate(c.date)}${c.chars ? ` · ${c.chars} תווים` : ''}`}</Text>
          ))}
        </Section>
      )}
      {run.template?.name && (
        <Section title="התבנית שנבחרה">
          <Text>{run.template.name}</Text>
          {run.template.reason && <Text type="supporting">{`למה: ${run.template.reason}`}</Text>}
          {run.template.candidates > 0 && <Text type="supporting">{`נבחרה מתוך ${run.template.candidates} תבניות`}</Text>}
        </Section>
      )}
      {run.rows.length > 0 && (
        <Section title="שורות ומחירים">
          <Table data={run.rows.map((r, i) => ({...r, id: i}))} columns={priceColumns} idKey="id" density="compact" />
        </Section>
      )}
      {(run.visit?.date || run.visit?.time) && (
        <Section title="מועד הגעה">
          <Text>{[formatDate(run.visit.date), run.visit.time].filter(Boolean).join(' · ')}</Text>
        </Section>
      )}
      {run.changes.length > 0 && (
        <Section title="מה השתנה מההרצה הקודמת">
          {run.changes.map((c, i) => (
            <Text key={i}>{`${c.field}: ${c.before || '—'} ← ${c.after || '—'}`}</Text>
          ))}
        </Section>
      )}
      {run.flags.length > 0 && (
        <Section title="לבדיקה">
          {run.flags.map((f, i) => (
            <HStack key={i} gap={2} vAlign="center" justify="between" wrap="wrap">
              <HStack gap={2} vAlign="center">
                <Badge variant={f.status === 'open' ? 'warning' : 'success'} label={f.status === 'open' ? 'פתוח' : 'נבדק'} />
                <Text>{f.text}</Text>
              </HStack>
              <Button
                size="sm"
                variant="ghost"
                label={f.status === 'open' ? 'סימון כנבדק' : 'פתיחה מחדש'}
                onClick={() => onFlag(i, f.status === 'open' ? 'checked' : 'open')}
              />
            </HStack>
          ))}
        </Section>
      )}
      {run.messages.length > 0 && (
        <Section title="הודעות שנשלחו">
          {run.messages.map((m, i) => (
            <Text
              key={i}
            >{`${PROVIDER[m.provider] || m.provider}${m.via ? ` (${m.via === 'template' ? 'תבנית' : m.via})` : ''}: ${m.sent ? 'נשלחה' : `לא נשלחה${m.error ? ` · ${m.error}` : ''}`}`}</Text>
          ))}
        </Section>
      )}
      {run.totals?.total > 0 && (
        <Section title="סכומים">
          <Text>{`לפני מע״מ ${money(run.totals.subtotal)} · מע״מ ${money(run.totals.vat)} · סה״כ ${money(run.totals.total)}`}</Text>
        </Section>
      )}
      {run.model && <Text type="supporting">{`מודל: ${run.model}`}</Text>}
    </VStack>
  );
}
