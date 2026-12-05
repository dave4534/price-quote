// Business rules shared by every data store: how a quote is drafted, what may change,
// and what signing does. Pure functions over plain records, so the JSON store and the
// Postgres store behave the same.
import {now, today} from '../records.js';
import {fail, pick, shapes} from '../schema.js';
import {settingsView} from '../views.js';

export const MAX_RUNS = 50;

/** Business #1: everything kept before businesses had their own space. */
export const DEFAULT_ORG_ID = 'org_1';

/** Fields copied from a quote that a fresh duplicate must not carry. */
export function duplicateInput(quote) {
  const {id: _, number, token, createdAt, updatedAt, signature, views, viewedAt, externalId, runs, runCount, openFlags, ...copy} = quote;
  return {...copy, status: 'draft', date: today(), expiry: ''};
}

/**
 * Builds the stored fields of a new quote (everything but id, number, token and timestamps).
 * `contacts.upsert(input)` and `contacts.get(id)` come from the store doing the work,
 * so the contact is matched or added in the same write as the quote.
 */
export async function draftQuote(rawSettings, template, input, contacts) {
  const settings = settingsView(rawSettings);
  let base = {
    header: settings.pdfHeader || '',
    notes: settings.defaultNotes || '',
    terms: settings.defaultTerms || '',
    paymentTerms: settings.defaultPaymentTerms || '',
    about: settings.defaultAbout || '',
    vatRate: settings.vatRate,
    items: [{description: '', details: '', qty: 1, price: 0}],
  };
  let templateId = '';
  if (input.templateId) {
    if (!template) throw fail(422, 'templateId does not match any template');
    const {id, name, createdAt, updatedAt, ...content} = template;
    base = {...base, ...structuredClone(content)};
    templateId = id;
  }
  const overrides = pick(shapes.quote, input, {partial: true});
  const data = {...pick(shapes.quote, {...base, ...overrides}), templateId};
  if (input.contact && !overrides.contactId) data.contactId = (await contacts.upsert(input.contact)).contact.id;
  const contact = data.contactId ? await contacts.get(data.contactId) : null;
  if (contact && !data.customer.name) data.customer = pick(shapes.quote, {customer: contact}).customer;
  if (input.contact && !data.customer.name) data.customer = pick(shapes.quote, {customer: input.contact}).customer;
  data.date ||= today();
  if (!data.expiry && data.validityDays) {
    data.expiry = new Date(Date.parse(data.date) + data.validityDays * 86400000).toISOString().slice(0, 10);
  }
  // Signing is only ever recorded by the customer's own signature.
  if (data.status === 'signed') data.status = 'draft';
  return data;
}

/** The changes a PATCH may apply to a quote, or null when a signed quote is left as is. */
export function quoteChanges(quote, input) {
  const changes = pick(shapes.quote, input, {partial: true});
  delete changes.externalId;
  if (quote.signature) {
    if (Object.keys(changes).some((key) => key !== 'status')) throw fail(409, 'A signed quote cannot be edited. Duplicate it instead.');
    return null;
  }
  if (changes.status === 'signed') throw fail(422, 'Only the customer can sign a quote');
  return {...changes, updatedAt: now()};
}

export const quoteSentChanges = (quote) =>
  quote.signature ? null : {status: quote.requireSignature ? 'awaiting_signature' : 'to_send', sentAt: now()};

export const documentSentChanges = (doc) => (doc.signature ? null : {status: 'sent', sentAt: now()});

export const signatureImage = (value) => {
  if (typeof value !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 300000) {
    throw fail(422, 'A signature is required');
  }
  return value;
};

export const signerName = (value) => {
  const name = String(value || '')
    .trim()
    .slice(0, 200);
  if (!name) throw fail(422, 'The signer name is required');
  return name;
};

/** The changes a customer's sign or decline makes to a quote, checked in the order customers see. */
export function quoteResponseChanges(quote, action, input, ip) {
  if (quote.signature) throw fail(409, 'This quote is already signed');
  if (quote.expiry && quote.expiry < today()) throw fail(409, 'This quote has expired');
  if (action === 'decline') return {status: 'declined', declinedAt: now()};
  if (!quote.requireSignature) throw fail(409, 'This quote does not ask for a signature');
  return {signature: {name: signerName(input.name), image: signatureImage(input.signature), at: now(), ip}, status: 'signed'};
}

/** Defaults and derived fields of a document, applied on every create and update. */
export function prepareDocument(doc, input, contact, randomToken, hashPassword) {
  doc.token ||= randomToken();
  doc.status ||= 'draft';
  doc.views ||= 0;
  if (contact && !doc.recipient?.name) doc.recipient = {name: contact.name, phone: contact.phone, email: contact.email};
  if (input.password) doc.passwordHash = hashPassword(String(input.password).slice(0, 100));
  if (input.password === '') delete doc.passwordHash;
}

export function documentCopy(source, asTemplate) {
  const entry = pick(shapes.document, {...source, isTemplate: asTemplate});
  if (entry.isTemplate) Object.assign(entry, {contactId: '', recipient: {name: '', phone: '', email: ''}, dueDate: ''});
  return entry;
}

/** Defaults of a business card; the store checks that the slug is free. */
export function prepareCard(card, randomToken) {
  card.slug ||= `card-${randomToken(5)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')}`;
  card.stats ||= {views: 0, call: 0, whatsapp: 0, save: 0, email: 0, website: 0};
}

export const slugTaken = () => fail(409, 'This card address is already taken');

/** What a contact sent in matches: same phone digits or same email. */
export function contactMatcher(input) {
  const data = pick(shapes.contact, input);
  const digits = data.phone.replace(/\D/g, '');
  const email = data.email.toLowerCase();
  return {
    data,
    digits,
    email,
    matches: (c) => (digits && c.phone.replace(/\D/g, '') === digits) || (email && c.email.toLowerCase() === email),
    // Only the fields actually sent, and only non-empty ones, update an existing contact.
    updates: Object.fromEntries(Object.entries(pick(shapes.contact, input, {partial: true})).filter(([, v]) => v)),
  };
}

export function mergeSettings(settings, changes, randomToken) {
  Object.assign(settings, changes);
  if (settings.webhookUrl) settings.webhookSecret ||= randomToken(24);
  return settings;
}

export const quoteMatchesFilters = ({status, contactId, q, externalId}) => {
  const needle = String(q || '').toLowerCase();
  return (x) =>
    (!status || x.status === status) &&
    (!contactId || x.contactId === contactId) &&
    (!externalId || x.externalId === externalId) &&
    (!needle || `${x.number} ${x.title} ${x.customer?.name} ${x.customer?.phone}`.toLowerCase().includes(needle));
};

export const runCounts = (runs = []) => ({
  runCount: runs.length,
  openFlags: runs.flatMap((r) => r.flags || []).filter((f) => f.status === 'open').length,
});
