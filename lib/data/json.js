// The data module over the single JSON document in lib/store.js (Vercel Blob in production,
// ./.data locally). Every operation takes a context first; this store holds one business,
// so the context is accepted and not used yet.
import {randomUUID} from 'node:crypto';
import {hashPassword, randomToken} from '../auth.js';
import {find, now, record} from '../records.js';
import {fail, pick, shapes} from '../schema.js';
import {getFile, mutate, putFile, readDb, removeFile} from '../store.js';
import {settingsView} from '../views.js';
import * as rules from './rules.js';

// Quotes leave the store without their heavy decision runs, carrying only counts.
const quoteOut = ({runs, ...quote}) => ({...quote, ...rules.runCounts(runs)});

function upsertContact(db, input) {
  const {data, matches, updates} = rules.contactMatcher(input);
  const existing = db.contacts.find(matches);
  if (existing) {
    Object.assign(existing, updates, {updatedAt: now()});
    return {contact: existing, created: false};
  }
  const contact = record(data);
  db.contacts.unshift(contact);
  return {contact, created: true};
}

async function createQuote(db, input) {
  if (input.externalId) {
    const existing = db.quotes.find((q) => q.externalId === String(input.externalId));
    if (existing) return {quote: existing, created: false};
  }
  const template = input.templateId ? db.templates.find((t) => t.id === input.templateId) : null;
  const data = await rules.draftQuote(db.settings, template, input, {
    upsert: async (contact) => upsertContact(db, contact),
    get: async (id) => db.contacts.find((c) => c.id === id),
  });
  const number = settingsView(db.settings).nextQuoteNumber;
  db.settings.nextQuoteNumber = number + 1;
  const quote = record({...data, number, token: randomToken(), views: 0});
  db.quotes.unshift(quote);
  return {quote, created: true};
}

function prepareCard(db, card) {
  rules.prepareCard(card, randomToken);
  if (db.cards.some((c) => c.id !== card.id && c.slug === card.slug)) throw rules.slugTaken();
  if (card.isPrimary) for (const other of db.cards) if (other.id !== card.id) other.isPrimary = false;
}

function prepareDocument(db, doc, input = {}) {
  rules.prepareDocument(
    doc,
    input,
    db.contacts.find((c) => c.id === doc.contactId),
    randomToken,
    hashPassword,
  );
}

function collection(name, {prepare, beforeUpdate} = {}) {
  return {
    list: async (_ctx) => (await readDb())[name],
    get: async (_ctx, id) => find(await readDb(), name, id),
    create: (_ctx, fields, input = {}) =>
      mutate((db) => {
        const entry = record(fields);
        prepare?.(db, entry, input);
        db[name].unshift(entry);
        return entry;
      }),
    update: (_ctx, id, changes, input = {}) =>
      mutate((db) => {
        const entry = find(db, name, id);
        beforeUpdate?.(entry);
        Object.assign(entry, changes, {updatedAt: now()});
        prepare?.(db, entry, input);
        return entry;
      }),
    remove: (_ctx, id) =>
      mutate((db) => {
        find(db, name, id);
        db[name] = db[name].filter((x) => x.id !== id);
      }),
  };
}

export const settings = {
  get: async (_ctx) => (await readDb()).settings,
  update: (_ctx, changes) => mutate((db) => rules.mergeSettings(db.settings, changes, randomToken)),
};

export const templates = collection('templates');

export const contacts = {
  ...collection('contacts'),
  upsert: (_ctx, input) => mutate((db) => upsertContact(db, input)),
};

export const cards = collection('cards', {prepare: prepareCard});

export const documents = {
  ...collection('documents', {
    prepare: prepareDocument,
    beforeUpdate: (doc) => {
      if (doc.signature) throw fail(409, 'A signed document cannot be edited');
    },
  }),
  markSent: (_ctx, id) =>
    mutate((db) => {
      const doc = find(db, 'documents', id);
      Object.assign(doc, rules.documentSentChanges(doc));
      return doc;
    }),
  duplicate: (_ctx, id, {asTemplate = false} = {}) =>
    mutate((db) => {
      const entry = record(rules.documentCopy(find(db, 'documents', id), asTemplate));
      prepareDocument(db, entry);
      db.documents.unshift(entry);
      return entry;
    }),
};

export const quotes = {
  list: async (_ctx, filters = {}) => (await readDb()).quotes.filter(rules.quoteMatchesFilters(filters)).map(quoteOut),
  get: async (_ctx, id) => quoteOut(find(await readDb(), 'quotes', id)),
  create: async (_ctx, input) => {
    const {quote, created} = await mutate((db) => createQuote(db, input));
    return {quote: quoteOut(quote), created};
  },
  update: async (_ctx, id, input) =>
    quoteOut(
      await mutate((db) => {
        const quote = find(db, 'quotes', id);
        Object.assign(quote, rules.quoteChanges(quote, input));
        return quote;
      }),
    ),
  remove: (_ctx, id) =>
    mutate((db) => {
      find(db, 'quotes', id);
      db.quotes = db.quotes.filter((x) => x.id !== id);
    }),
  duplicate: async (_ctx, id) =>
    quoteOut(await mutate(async (db) => (await createQuote(db, rules.duplicateInput(find(db, 'quotes', id)))).quote)),
  markSent: async (_ctx, id) =>
    quoteOut(
      await mutate((db) => {
        const quote = find(db, 'quotes', id);
        Object.assign(quote, rules.quoteSentChanges(quote));
        return quote;
      }),
    ),
  saveAsTemplate: (_ctx, id, name) =>
    mutate((db) => {
      const quote = find(db, 'quotes', id);
      const saved = record(pick(shapes.template, {...quote, name: name || quote.title}));
      db.templates.unshift(saved);
      return saved;
    }),
};

export const runs = {
  list: async (_ctx, quoteId) => find(await readDb(), 'quotes', quoteId).runs || [],
  add: (_ctx, quoteId, fields) =>
    mutate((db) => {
      const quote = find(db, 'quotes', quoteId);
      const saved = {id: randomUUID(), at: now(), ...fields};
      quote.runs = [...(quote.runs || []), saved].slice(-rules.MAX_RUNS);
      return saved;
    }),
  /** Sets one flag's status; returns the run, or null when the run or flag does not exist. */
  setFlag: (_ctx, quoteId, runId, index, status) =>
    mutate((db) => {
      const run = (find(db, 'quotes', quoteId).runs || []).find((r) => r.id === runId);
      const flag = run?.flags?.[index];
      if (!flag) return null;
      flag.status = status;
      return run;
    }),
};

export const files = {
  put: async (_ctx, buffer, contentType) => {
    const id = randomToken();
    await putFile(id, buffer, contentType);
    return id;
  },
  get: (_ctx, id) => getFile(id),
  remove: (_ctx, id) => removeFile(id),
};

// Links opened by customers: found by token or slug, never by signing in.
// Each lookup returns the context of the business the record belongs to.
const ownerContext = () => ({orgId: rules.DEFAULT_ORG_ID});

export const publicLinks = {
  quote: async (token) => {
    const db = await readDb();
    const quote = db.quotes.find((q) => q.token === token);
    if (!quote) return null;
    const card = db.cards.find((c) => c.isPrimary);
    return {ctx: ownerContext(), quote: quoteOut(quote), settings: db.settings, cardSlug: card?.slug || null};
  },
  quoteViewed: async (_ctx, token) =>
    quoteOut(
      await mutate((db) => {
        const quote = db.quotes.find((q) => q.token === token);
        quote.views = (quote.views || 0) + 1;
        quote.viewedAt = now();
        return quote;
      }),
    ),
  respondToQuote: async (_ctx, token, action, input, ip) =>
    quoteOut(
      await mutate((db) => {
        const quote = db.quotes.find((q) => q.token === token);
        Object.assign(quote, rules.quoteResponseChanges(quote, action, input, ip));
        return quote;
      }),
    ),
  document: async (token) => {
    const db = await readDb();
    const doc = db.documents.find((d) => d.token === token && !d.isTemplate);
    return doc ? {ctx: ownerContext(), doc, settings: db.settings} : null;
  },
  documentViewed: (_ctx, token) =>
    mutate((db) => {
      const doc = db.documents.find((d) => d.token === token);
      doc.views = (doc.views || 0) + 1;
      doc.viewedAt = now();
      return doc;
    }),
  signDocument: (_ctx, token, changes) =>
    mutate((db) => {
      const doc = db.documents.find((d) => d.token === token);
      if (doc.signature) throw fail(409, 'This document is already signed');
      Object.assign(doc, changes, {updatedAt: now()});
      return doc;
    }),
  card: async (slug) => {
    const card = (await readDb()).cards.find((c) => c.slug === slug);
    return card ? {ctx: ownerContext(), card} : null;
  },
  cardEvent: (_ctx, slug, key) =>
    mutate((db) => {
      const card = db.cards.find((c) => c.slug === slug);
      card.stats[key] = (card.stats[key] || 0) + 1;
    }),
};
