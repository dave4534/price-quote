import React, {useMemo, useState} from 'react';
import {Card} from '@astryxdesign/core/Card';
import {Badge} from '@astryxdesign/core/Badge';
import {Button} from '@astryxdesign/core/Button';
import {Grid} from '@astryxdesign/core/Grid';
import {MoreMenu} from '@astryxdesign/core/MoreMenu';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {Selector} from '@astryxdesign/core/Selector';
import {pixel, Table} from '@astryxdesign/core/Table';
import {Text} from '@astryxdesign/core/Text';
import {TextInput} from '@astryxdesign/core/TextInput';
import {formatDate, money, QUOTE_STATUS} from '../../shared/model.js';
import {Loading, Metric, Modal, PageHeader} from '../components/ui.jsx';
import {Icon} from '@astryxdesign/core/Icon';
import {EyeIcon} from '@phosphor-icons/react/dist/csr/Eye';
import {PencilSimpleIcon} from '@phosphor-icons/react/dist/csr/PencilSimple';
import {attempt, api, navigate, useData} from '../lib/app.js';
import QuotePanel from './QuotePanel.jsx';

export const STATUS_COLOR = {draft: 'neutral', to_send: 'warning', awaiting_signature: 'info', signed: 'success', declined: 'error'};

/** Pick a template and a contact, then open the new quote for editing. */
export function NewQuoteDialog({isOpen, onClose, templateId = '', contactId = ''}) {
  const templates = useData(isOpen ? 'v1/templates' : null);
  const contacts = useData(isOpen ? 'v1/contacts' : null);
  const [template, setTemplate] = useState(templateId);
  const [contact, setContact] = useState(contactId);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    const quote = await attempt(() =>
      api('v1/quotes', {method: 'POST', body: {templateId: template || undefined, contactId: contact || undefined}}),
    );
    setBusy(false);
    if (quote) {
      onClose();
      navigate(`/quotes/${quote.id}`);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="הצעת מחיר חדשה"
      footer={
        <>
          <Button label="ביטול" onClick={onClose} />
          <Button label="יצירת הצעה" variant="primary" isLoading={busy} onClick={create} />
        </>
      }
    >
      <Selector
        label="תבנית"
        hasSearch
        value={template}
        onChange={setTemplate}
        options={[
          {value: '', label: 'ללא תבנית (הצעה ריקה)'},
          ...(templates.data || []).map((t) => ({value: t.id, label: t.name || t.title})),
        ]}
      />
      <Selector
        label="לקוח"
        hasSearch
        value={contact}
        onChange={setContact}
        options={[
          {value: '', label: 'אמלא את הפרטים בהצעה'},
          ...(contacts.data || []).map((c) => ({value: c.id, label: [c.name, c.phone].filter(Boolean).join(' · ')})),
        ]}
      />
    </Modal>
  );
}

export default function Quotes() {
  const quotes = useData('v1/quotes');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState(null);
  const all = quotes.data || [];
  const opened = all.find((q) => q.id === openId) || null;
  // Clicking anywhere on a row opens its panel; buttons and menus inside the row keep their own action.
  const rowClick = useMemo(
    () => ({
      rowModel: 'flat',
      transformBodyRow: (props, item) => ({
        ...props,
        htmlProps: {
          ...props.htmlProps,
          className: [props.htmlProps?.className, 'row-link'].filter(Boolean).join(' '),
          onClick: (event) => {
            props.htmlProps?.onClick?.(event);
            if (!event.currentTarget.contains(event.target) || event.target.closest('button, a, input, [role="menu"]')) return;
            setOpenId(item.id);
          },
        },
      }),
    }),
    [],
  );
  const sum = (list) => money(list.reduce((total, q) => total + q.totals.total, 0));
  const by = (key) => all.filter((q) => q.status === key);
  const shown = all.filter(
    (q) =>
      (status === 'all' || q.status === status) &&
      `${q.number} ${q.title} ${q.customer?.name} ${q.customer?.phone}`.toLowerCase().includes(search.toLowerCase()),
  );

  const columns = [
    {
      key: 'number',
      header: 'מס׳',
      renderCell: (q) => <Button label={`#${q.number}`} variant="ghost" size="sm" onClick={() => setOpenId(q.id)} />,
    },
    {key: 'customer', header: 'לקוח', renderCell: (q) => q.customer?.name || '—'},
    {
      key: 'title',
      header: 'כותרת ההצעה',
      renderCell: (q) => <Button label={q.title || 'ללא כותרת'} variant="ghost" size="sm" onClick={() => setOpenId(q.id)} />,
    },
    {key: 'date', header: 'תאריך', renderCell: (q) => formatDate(q.date)},
    {key: 'status', header: 'סטטוס', renderCell: (q) => <Badge variant={STATUS_COLOR[q.status]} label={QUOTE_STATUS[q.status]} />},
    {key: 'views', header: 'צפיות', renderCell: (q) => q.views || '—'},
    {key: 'total', header: 'סכום', renderCell: (q) => <Text weight="semibold">{money(q.totals.total)}</Text>},
    {
      key: 'actions',
      header: '',
      width: pixel(56),
      renderCell: (q) => (
        <MoreMenu
          label={`פעולות להצעה ${q.number}`}
          size="sm"
          items={[
            {label: 'צפייה בפריט', icon: <Icon icon={EyeIcon} />, onClick: () => setOpenId(q.id)},
            {label: 'עריכה', icon: <Icon icon={PencilSimpleIcon} />, onClick: () => navigate(`/quotes/${q.id}`)},
          ]}
        />
      ),
    },
  ];

  return (
    <VStack gap={5}>
      <PageHeader title="הצעות מחיר" subtitle="מעקב, שליחה וחתימה במקום אחד">
        <Button label="תבניות" onClick={() => navigate('/templates')} />
        <Button label="הצעת מחיר חדשה" variant="primary" onClick={() => setCreating(true)} />
      </PageHeader>
      {!quotes.data ? (
        <Loading error={quotes.error} />
      ) : (
        <>
          <Grid columns={{minWidth: 180}} gap={3}>
            <Metric label={`${all.length} הצעות שנשמרו`} value={sum(all)} />
            <Metric label={`${by('signed').length} נחתמו`} value={sum(by('signed'))} />
            <Metric label={`${by('awaiting_signature').length} ממתינות לחתימה`} value={sum(by('awaiting_signature'))} />
            <Metric label="אחוז המרה" value={`${all.length ? Math.round((by('signed').length / all.length) * 1000) / 10 : 0}%`} />
          </Grid>
          <HStack justify="between" wrap="wrap" gap={2}>
            <SegmentedControl label="סינון לפי סטטוס" value={status} onChange={setStatus}>
              <SegmentedControlItem value="all" label="הכל" />
              {Object.entries(QUOTE_STATUS).map(([key, label]) => (
                <SegmentedControlItem key={key} value={key} label={label} />
              ))}
            </SegmentedControl>
            <TextInput label="חיפוש הצעות" isLabelHidden value={search} onChange={setSearch} placeholder="חיפוש לפי לקוח, כותרת או מספר" />
          </HStack>
          <Card padding={4}>
            <VStack className="scroll-x">
              <Table
                data={shown}
                columns={columns}
                idKey="id"
                hasHover
                plugins={{rowClick}}
                emptyState={<Text>לא נמצאו הצעות מחיר.</Text>}
              />
            </VStack>
          </Card>
        </>
      )}
      {creating && <NewQuoteDialog isOpen onClose={() => setCreating(false)} />}
      <QuotePanel quote={opened} onClose={() => setOpenId(null)} onChange={quotes.reload} />
    </VStack>
  );
}
