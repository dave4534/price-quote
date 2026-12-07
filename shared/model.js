// Shared by the browser and the server so totals and labels never disagree.
export const QUOTE_STATUS = {
  draft: 'טיוטה',
  to_send: 'צריך לשלוח',
  awaiting_signature: 'ממתינה לחתימה',
  signed: 'נחתמה',
  declined: 'לקוח לא מעוניין',
};

export const DOC_STATUS = {draft: 'טיוטה', sent: 'ממתין לחתימה', signed: 'נחתם'};

export const VAT_MODES = {
  none: 'המחיר ללא מע״מ',
  add: 'להוסיף מע״מ למחיר',
  included: 'המחיר כולל מע״מ',
};

const number = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const round = (value) => Math.round((value + Number.EPSILON) * 100) / 100;

export function totals(quote) {
  const subtotal = round((quote.items || []).reduce((sum, item) => sum + number(item.qty) * number(item.price), 0));
  const discount = round(
    Math.min(subtotal, Math.max(0, quote.discountType === 'percent' ? (subtotal * number(quote.discount)) / 100 : number(quote.discount))),
  );
  const net = round(subtotal - discount);
  const rate = number(quote.vatRate ?? 18);
  let vat = 0;
  let total = net;
  if (quote.vatMode === 'add') {
    vat = round((net * rate) / 100);
    total = round(net + vat);
  } else if (quote.vatMode === 'included') {
    vat = round(net - net / (1 + rate / 100));
  }
  return {subtotal, discount, net, vat, vatRate: rate, total};
}

export function money(value, currency = 'ILS') {
  const n = number(value);
  return new Intl.NumberFormat('he-IL', {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n);
}

export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-');
  return d ? `${d}/${m}/${y.slice(2)}` : String(iso);
}

/** Israeli numbers in the international form WhatsApp links need. */
export function whatsappNumber(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.startsWith('0') ? `972${digits.slice(1)}` : digits;
}

export const whatsappLink = (phone, text) => `https://wa.me/${whatsappNumber(phone)}?text=${encodeURIComponent(text)}`;

// ---- Sections: the parts of a quote, in the order the customer reads them ----------------
// Notes, terms, payment terms and about keep their text in their own fields (the API and
// older quotes use them); a custom section keeps its text in `body`.

export const SECTION_TITLES = {
  items: '',
  notes: 'הערות',
  terms: 'תנאים ומידע חשוב',
  paymentTerms: 'תנאי תשלום',
  about: 'קצת עלינו',
  images: 'תמונות רלוונטיות להצעת המחיר',
  text: 'סעיף חדש',
};

export const TEXT_FIELDS = ['notes', 'terms', 'paymentTerms', 'about'];
const BUILT_IN = ['items', 'images', ...TEXT_FIELDS];

/** The sections a quote shows: its own list, or the order every quote had before sections. */
export function quoteSections(quote = {}) {
  const saved = Array.isArray(quote.sections) ? quote.sections.filter((s) => s && s.kind) : [];
  if (!saved.length) {
    const kinds = ['items', 'notes', 'terms', ...['paymentTerms', 'about'].filter((k) => String(quote[k] ?? '').trim()), 'images'];
    return kinds.map((kind) => ({id: kind, kind, title: kind === 'about' ? '' : SECTION_TITLES[kind], body: ''}));
  }
  const seen = new Set();
  const list = saved.filter((s) => {
    if (!BUILT_IN.includes(s.kind)) return s.kind === 'text';
    if (seen.has(s.kind)) return false;
    seen.add(s.kind);
    return true;
  });
  if (!seen.has('items')) list.unshift({id: 'items', kind: 'items', title: '', body: ''});
  return list;
}

/** A section's text, wherever it is kept. */
export const sectionText = (quote, section) => (TEXT_FIELDS.includes(section.kind) ? (quote[section.kind] ?? '') : (section.body ?? ''));
