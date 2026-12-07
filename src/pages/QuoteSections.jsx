// The body of the quote form, laid out the way Morning's Proposal Plus editor is: one card per
// section, each one renamed, moved or removed from its header, items as table rows, and rich
// text sections. What the sections hold is Tik-Tok's quote: items, notes, terms and images.
import React, {useEffect, useRef, useState} from 'react';
import {Button} from '@astryxdesign/core/Button';
import {Card} from '@astryxdesign/core/Card';
import {Collapsible} from '@astryxdesign/core/Collapsible';
import {IconButton} from '@astryxdesign/core/IconButton';
import {HStack, VStack} from '@astryxdesign/core/Layout';
import {Selector} from '@astryxdesign/core/Selector';
import {Switch} from '@astryxdesign/core/Switch';
import {Table, TableBody, TableCell, TableHeader, TableHeaderCell, TableRow} from '@astryxdesign/core/Table';
import {Heading, Text} from '@astryxdesign/core/Text';
import {TextArea} from '@astryxdesign/core/TextArea';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Toolbar} from '@astryxdesign/core/Toolbar';
import {money, SECTION_TITLES, sectionText, TEXT_FIELDS, totals} from '../../shared/model.js';
import {editorHtml, fromEditorHtml, richLength, safeHref} from '../../shared/richtext.js';
import {ImageField, Modal} from '../components/ui.jsx';
import {ArrowDownIcon} from '@phosphor-icons/react/dist/csr/ArrowDown';
import {ArrowUpIcon} from '@phosphor-icons/react/dist/csr/ArrowUp';
import {CaretDownIcon} from '@phosphor-icons/react/dist/csr/CaretDown';
import {CaretUpIcon} from '@phosphor-icons/react/dist/csr/CaretUp';
import {CheckIcon} from '@phosphor-icons/react/dist/csr/Check';
import {LinkIcon} from '@phosphor-icons/react/dist/csr/Link';
import {ListBulletsIcon} from '@phosphor-icons/react/dist/csr/ListBullets';
import {ListNumbersIcon} from '@phosphor-icons/react/dist/csr/ListNumbers';
import {PencilSimpleIcon} from '@phosphor-icons/react/dist/csr/PencilSimple';
import {PlusIcon} from '@phosphor-icons/react/dist/csr/Plus';
import {TextBIcon} from '@phosphor-icons/react/dist/csr/TextB';
import {TextItalicIcon} from '@phosphor-icons/react/dist/csr/TextItalic';
import {TextUnderlineIcon} from '@phosphor-icons/react/dist/csr/TextUnderline';
import {TrashIcon} from '@phosphor-icons/react/dist/csr/Trash';

export const emptyItem = {description: '', details: '', qty: 1, price: 0};

const Numeric = ({value, onChange, label, isLabelHidden, width}) => (
  <TextInput
    label={label}
    isLabelHidden={isLabelHidden}
    width={width}
    inputMode="decimal"
    value={String(value ?? '')}
    onChange={(v) => /^\d*\.?\d*$/.test(v) && onChange(v)}
  />
);

const newId = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A section card: title with rename, move up and down, collapse and remove in its header. */
function SectionCard({title, placeholder, onRename, onUp, onDown, onRemove, children}) {
  const [isOpen, setOpen] = useState(true);
  const [isRenaming, setRenaming] = useState(false);
  return (
    <Card padding={4}>
      <VStack gap={3}>
        <HStack justify="between" vAlign="center" gap={2} wrap="wrap">
          {isRenaming ? (
            <HStack gap={1} vAlign="end">
              <TextInput label="שם הסעיף" value={title} onChange={onRename} placeholder={placeholder} />
              <IconButton label="סיום שינוי שם" icon={<CheckIcon />} variant="ghost" onClick={() => setRenaming(false)} />
            </HStack>
          ) : (
            <HStack gap={1} vAlign="center">
              <Heading level={2}>{title || placeholder}</Heading>
              {onRename && (
                <IconButton
                  label="שינוי שם הסעיף"
                  icon={<PencilSimpleIcon />}
                  variant="ghost"
                  size="sm"
                  onClick={() => setRenaming(true)}
                />
              )}
            </HStack>
          )}
          <HStack gap={0.5} vAlign="center">
            {onUp && <IconButton label="העברה למעלה" icon={<ArrowUpIcon />} variant="ghost" size="sm" onClick={onUp} />}
            {onDown && <IconButton label="העברה למטה" icon={<ArrowDownIcon />} variant="ghost" size="sm" onClick={onDown} />}
            {onRemove && <IconButton label="הסרת הסעיף" icon={<TrashIcon />} variant="ghost" size="sm" onClick={onRemove} />}
            <IconButton
              label={isOpen ? 'כיווץ' : 'הרחבה'}
              icon={isOpen ? <CaretUpIcon /> : <CaretDownIcon />}
              variant="ghost"
              size="sm"
              onClick={() => setOpen(!isOpen)}
            />
          </HStack>
        </HStack>
        {isOpen && children}
      </VStack>
    </Card>
  );
}

/** Rich text with bold, italic, underline, lists and links. Unformatted text is kept as plain text. */
export function RichTextField({label, value, onChange, max, isDisabled}) {
  const ref = useRef(null);
  const shown = useRef(null);
  const range = useRef(null);
  const [link, setLink] = useState(null);

  useEffect(() => {
    if (ref.current && value !== shown.current) {
      ref.current.innerHTML = editorHtml(value);
      shown.current = value;
    }
  }, [value]);

  const emit = () => {
    const next = fromEditorHtml(ref.current.innerHTML, ref.current.textContent);
    shown.current = next;
    onChange(next);
  };
  // The toolbar takes the focus, so the last selection inside the text is kept and put back.
  const saveRange = () => {
    const selection = window.getSelection();
    if (selection.rangeCount && ref.current.contains(selection.anchorNode)) range.current = selection.getRangeAt(0).cloneRange();
  };
  const restoreRange = () => {
    ref.current.focus();
    const selection = window.getSelection();
    if (range.current) {
      selection.removeAllRanges();
      selection.addRange(range.current);
    }
    return selection;
  };
  const run = (command) => {
    restoreRange();
    document.execCommand(command, false);
    emit();
    saveRange();
  };
  const addLink = () => {
    const href = safeHref(link);
    setLink(null);
    if (!href) return;
    const selection = restoreRange();
    if (selection.isCollapsed) document.execCommand('insertText', false, href);
    else document.execCommand('createLink', false, href);
    emit();
  };
  const tools = [
    ['bold', 'מודגש', TextBIcon],
    ['italic', 'נטוי', TextItalicIcon],
    ['underline', 'קו תחתון', TextUnderlineIcon],
    ['insertUnorderedList', 'רשימה', ListBulletsIcon],
    ['insertOrderedList', 'רשימה ממוספרת', ListNumbersIcon],
  ];
  const length = richLength(value);

  return (
    <VStack gap={1}>
      <Toolbar
        label={`עיצוב: ${label}`}
        size="sm"
        dividers={['bottom']}
        startContent={
          <HStack gap={0.5}>
            {tools.map(([command, name, Icon]) => (
              <IconButton
                key={command}
                label={name}
                icon={<Icon />}
                variant="ghost"
                size="sm"
                isDisabled={isDisabled}
                onClick={() => run(command)}
              />
            ))}
            <IconButton
              label="קישור"
              icon={<LinkIcon />}
              variant="ghost"
              size="sm"
              isDisabled={isDisabled}
              onClick={() => setLink('https://')}
            />
          </HStack>
        }
        endContent={
          <Text type="supporting" color="secondary" weight={max && length > max ? 'bold' : undefined}>
            {max ? `${length.toLocaleString('he-IL')}/${max.toLocaleString('he-IL')}` : length.toLocaleString('he-IL')}
          </Text>
        }
      />
      {/* The one raw element here: a contentEditable surface, which no Astryx component offers. */}
      <div
        ref={ref}
        className="richtext"
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        contentEditable={!isDisabled}
        suppressContentEditableWarning
        onInput={() => {
          emit();
          saveRange();
        }}
        onKeyUp={saveRange}
        onMouseUp={saveRange}
        onPaste={(event) => {
          event.preventDefault();
          document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
        }}
      />
      <Modal
        isOpen={link !== null}
        onClose={() => setLink(null)}
        title="הוספת קישור"
        width={420}
        footer={<Button label="הוספה" variant="primary" onClick={addLink} />}
      >
        <TextInput label="כתובת" value={link || ''} onChange={setLink} placeholder="https://" />
      </Modal>
    </VStack>
  );
}

/** Items as table rows, Morning style: description with details under it, quantity, price, line total. */
function ItemsSection({form, set}) {
  const items = form.items || [];
  const sum = totals(form);
  const setItem = (index, key, value) =>
    set(
      'items',
      items.map((item, i) => (i === index ? {...item, [key]: value} : item)),
    );
  const move = (index, to) => {
    const next = [...items];
    [next[index], next[to]] = [next[to], next[index]];
    set('items', next);
  };
  return (
    <VStack gap={3}>
      <Table dividers="rows" verticalAlign="top" density="compact">
        <TableHeader>
          <TableRow>
            <TableHeaderCell>תיאור</TableHeaderCell>
            <TableHeaderCell>כמות</TableHeaderCell>
            <TableHeaderCell>מחיר</TableHeaderCell>
            <TableHeaderCell>סה&quot;כ</TableHeaderCell>
            <TableHeaderCell>
              <Text type="supporting" color="secondary">
                פעולות
              </Text>
            </TableHeaderCell>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item, i) => (
            <TableRow key={i}>
              <TableCell>
                <VStack gap={1}>
                  <TextArea
                    label={`תיאור שורה ${i + 1}`}
                    isLabelHidden
                    rows={3}
                    placeholder="תיאור"
                    value={item.description}
                    onChange={(v) => setItem(i, 'description', v)}
                  />
                  <TextArea
                    label={`פרטים לשורה ${i + 1}`}
                    isLabelHidden
                    rows={3}
                    placeholder="פרטים והבהרות"
                    value={item.details}
                    onChange={(v) => setItem(i, 'details', v)}
                  />
                </VStack>
              </TableCell>
              <TableCell>
                <Numeric
                  label={`כמות שורה ${i + 1}`}
                  isLabelHidden
                  width="4.5rem"
                  value={item.qty}
                  onChange={(v) => setItem(i, 'qty', v)}
                />
              </TableCell>
              <TableCell>
                <Numeric
                  label={`מחיר שורה ${i + 1}`}
                  isLabelHidden
                  width="6.5rem"
                  value={item.price}
                  onChange={(v) => setItem(i, 'price', v)}
                />
              </TableCell>
              <TableCell>
                <Text weight="semibold">{money((Number(item.qty) || 0) * (Number(item.price) || 0))}</Text>
              </TableCell>
              <TableCell>
                <VStack gap={0.5}>
                  {i > 0 && (
                    <IconButton label="העברת השורה למעלה" icon={<ArrowUpIcon />} variant="ghost" size="sm" onClick={() => move(i, i - 1)} />
                  )}
                  {i < items.length - 1 && (
                    <IconButton
                      label="העברת השורה למטה"
                      icon={<ArrowDownIcon />}
                      variant="ghost"
                      size="sm"
                      onClick={() => move(i, i + 1)}
                    />
                  )}
                  <IconButton
                    label="מחיקת השורה"
                    icon={<TrashIcon />}
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      set(
                        'items',
                        items.filter((_, n) => n !== i),
                      )
                    }
                  />
                </VStack>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <HStack>
        <Button label="הוספת שורה" icon={<PlusIcon />} variant="ghost" onClick={() => set('items', [...items, {...emptyItem}])} />
      </HStack>

      <Collapsible defaultIsOpen={Number(form.discount) > 0} trigger={<Text weight="semibold">הנחה</Text>}>
        <HStack gap={2} wrap="wrap" vAlign="end">
          <Numeric label="הנחה" value={form.discount || ''} onChange={(v) => set('discount', v)} />
          <Selector
            label="סוג הנחה"
            value={form.discountType || 'amount'}
            onChange={(v) => set('discountType', v)}
            options={[
              {value: 'amount', label: '₪'},
              {value: 'percent', label: '%'},
            ]}
          />
        </HStack>
      </Collapsible>
      <Collapsible defaultIsOpen={form.vatMode !== 'none'} trigger={<Text weight="semibold">מע&quot;מ</Text>}>
        <HStack gap={3} wrap="wrap" vAlign="end">
          <Switch
            label={form.vatMode === 'included' ? 'המחירים כוללים מע"מ' : 'הוספת מע"מ למחיר'}
            value={form.vatMode !== 'none'}
            onChange={(on) => set('vatMode', on ? 'add' : 'none')}
          />
          {form.vatMode !== 'none' && <Numeric label='שיעור מע"מ %' value={form.vatRate} onChange={(v) => set('vatRate', v)} />}
        </HStack>
      </Collapsible>

      <Table dividers="rows" density="compact">
        <TableBody>
          {sum.discount > 0 && (
            <>
              <TableRow>
                <TableCell>סה&quot;כ לפני הנחה</TableCell>
                <TableCell>{money(sum.subtotal)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>הנחה</TableCell>
                <TableCell>{money(-sum.discount)}</TableCell>
              </TableRow>
            </>
          )}
          {form.vatMode === 'add' && (
            <>
              <TableRow>
                <TableCell>סה&quot;כ</TableCell>
                <TableCell>{money(sum.net)}</TableCell>
              </TableRow>
              <TableRow>
                <TableCell>מע&quot;מ ({sum.vatRate}%)</TableCell>
                <TableCell>{money(sum.vat)}</TableCell>
              </TableRow>
            </>
          )}
          <TableRow>
            <TableCell>
              <Text weight="bold">{form.vatMode === 'add' ? 'סה"כ לתשלום' : 'סה"כ'}</Text>
            </TableCell>
            <TableCell>
              <Text weight="bold">{money(sum.total)}</Text>
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </VStack>
  );
}

const ADD_LABELS = {notes: 'הערות', terms: 'תנאים', images: 'תמונות'};
const MAX_TEXT = {notes: 10000, terms: 20000, paymentTerms: 5000, about: 10000, text: 40000};

/** Every section of the quote, in order, plus the button that adds one. */
export function QuoteSections({form, set, locked}) {
  const sections = form.sections;
  const setSections = (next) => set('sections', next);
  const update = (index, patch) => setSections(sections.map((s, i) => (i === index ? {...s, ...patch} : s)));
  const move = (index, to) => {
    const next = [...sections];
    [next[index], next[to]] = [next[to], next[index]];
    setSections(next);
  };
  const missing = ['notes', 'terms', 'images'].filter((kind) => !sections.some((s) => s.kind === kind));
  const add = (kind) => setSections([...sections, {id: kind === 'text' ? newId() : kind, kind, title: SECTION_TITLES[kind], body: ''}]);

  return (
    <VStack gap={4}>
      {sections.map((section, i) => {
        const controls = {
          title: section.title,
          placeholder: section.kind === 'items' ? 'שירותים ומחירים' : SECTION_TITLES[section.kind],
          onRename: locked ? undefined : (title) => update(i, {title}),
          onUp: locked || i === 0 ? undefined : () => move(i, i - 1),
          onDown: locked || i === sections.length - 1 ? undefined : () => move(i, i + 1),
          onRemove: locked || section.kind === 'items' ? undefined : () => setSections(sections.filter((_, n) => n !== i)),
        };
        let body;
        if (section.kind === 'items') body = <ItemsSection form={form} set={set} />;
        else if (section.kind === 'images')
          body = <ImageField label="תמונות להצעה" max={50} value={form.imageIds} onChange={(v) => set('imageIds', v)} />;
        else
          body = (
            <RichTextField
              label={section.title || SECTION_TITLES[section.kind]}
              value={sectionText(form, section)}
              max={MAX_TEXT[section.kind]}
              isDisabled={locked}
              onChange={(v) => (TEXT_FIELDS.includes(section.kind) ? set(section.kind, v) : update(i, {body: v}))}
            />
          );
        return (
          <SectionCard key={section.id || i} {...controls}>
            {body}
          </SectionCard>
        );
      })}
      {!locked && (
        <HStack gap={2} wrap="wrap">
          <Button label="הוספת סעיף" icon={<PlusIcon />} onClick={() => add('text')} />
          {missing.map((kind) => (
            <Button key={kind} label={`הוספת ${ADD_LABELS[kind]}`} variant="ghost" icon={<PlusIcon />} onClick={() => add(kind)} />
          ))}
        </HStack>
      )}
    </VStack>
  );
}
