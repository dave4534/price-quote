// Quotes, their decision runs, dashboard stats and the unsaved-quote preview.
import {randomUUID} from 'node:crypto';
import {totals} from '../../shared/model.js';
import {randomToken} from '../auth.js';
import {readJson, send, sendFile, sendHtml} from '../http.js';
import {htmlToPdf} from '../pdf.js';
import {find, now, record, today} from '../records.js';
import {quoteHtml} from '../render.js';
import {fail, pick, shapes} from '../schema.js';
import {mutate, readDb} from '../store.js';
import {quoteView, settingsView} from '../views.js';
import {emit} from '../webhooks.js';
import {upsertContact} from './contacts.js';

const MAX_RUNS = 50;

async function quoteRuns(req, res, id, [runId, sub, index]) {
  if (!runId) {
    if (req.method === 'GET') return send(res, 200, {data: find(await readDb(), 'quotes', id).runs || []});
    if (req.method === 'POST') {
      const input = await readJson(req);
      const run = await mutate((db) => {
        const quote = find(db, 'quotes', id);
        const saved = {id: randomUUID(), at: now(), ...pick(shapes.decisionRun, input)};
        quote.runs = [...(quote.runs || []), saved].slice(-MAX_RUNS);
        return saved;
      });
      return send(res, 201, {data: run});
    }
  } else if (req.method === 'PATCH' && sub === 'flags' && index != null) {
    const {status} = await readJson(req);
    if (!['open', 'checked'].includes(status)) throw fail(422, 'status must be open or checked');
    const run = await mutate((db) => {
      const found = (find(db, 'quotes', id).runs || []).find((r) => r.id === runId);
      const flag = found?.flags[Number(index)];
      if (!flag) throw fail(404, 'Not found');
      flag.status = status;
      return found;
    });
    return send(res, 200, {data: run});
  }
  throw fail(405, 'Method not allowed');
}

function createQuote(db, input) {
  const settings = settingsView(db.settings);
  if (input.externalId) {
    const existing = db.quotes.find((q) => q.externalId === String(input.externalId));
    if (existing) return {quote: existing, created: false};
  }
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
    const template = db.templates.find((t) => t.id === input.templateId);
    if (!template) throw fail(422, 'templateId does not match any template');
    const {id, name, createdAt, updatedAt, ...content} = template;
    base = {...base, ...structuredClone(content)};
    templateId = id;
  }
  const overrides = pick(shapes.quote, input, {partial: true});
  const data = {...pick(shapes.quote, {...base, ...overrides}), templateId};
  if (input.contact && !overrides.contactId) data.contactId = upsertContact(db, input.contact).contact.id;
  const contact = db.contacts.find((c) => c.id === data.contactId);
  if (contact && !data.customer.name) data.customer = pick(shapes.quote, {customer: contact}).customer;
  if (input.contact && !data.customer.name) data.customer = pick(shapes.quote, {customer: input.contact}).customer;
  data.date ||= today();
  if (!data.expiry && data.validityDays) {
    data.expiry = new Date(Date.parse(data.date) + data.validityDays * 86400000).toISOString().slice(0, 10);
  }
  // Signing is only ever recorded by the customer's own signature.
  if (data.status === 'signed') data.status = 'draft';
  const number = settings.nextQuoteNumber;
  db.settings.nextQuoteNumber = number + 1;
  const quote = record({...data, number, token: randomToken(), views: 0});
  db.quotes.unshift(quote);
  return {quote, created: true};
}

function updateQuote(db, id, input) {
  const quote = find(db, 'quotes', id);
  const changes = pick(shapes.quote, input, {partial: true});
  delete changes.externalId;
  if (quote.signature) {
    if (Object.keys(changes).some((key) => key !== 'status')) throw fail(409, 'A signed quote cannot be edited. Duplicate it instead.');
    return quote;
  }
  if (changes.status === 'signed') throw fail(422, 'Only the customer can sign a quote');
  Object.assign(quote, changes, {updatedAt: now()});
  return quote;
}

export async function quotes(req, res, [id, action, ...more]) {
  const method = req.method;
  if (id && action === 'runs') return quoteRuns(req, res, id, more);
  if (!id) {
    if (method === 'GET') {
      const db = await readDb();
      const {status, contactId, q, externalId} = req.query;
      const needle = String(q || '').toLowerCase();
      const found = db.quotes.filter(
        (x) =>
          (!status || x.status === status) &&
          (!contactId || x.contactId === contactId) &&
          (!externalId || x.externalId === externalId) &&
          (!needle || `${x.number} ${x.title} ${x.customer?.name} ${x.customer?.phone}`.toLowerCase().includes(needle)),
      );
      return send(res, 200, {data: found.map((x) => quoteView(req, x))});
    }
    if (method === 'POST') {
      const input = await readJson(req);
      const {quote, created} = await mutate((db) => createQuote(db, input));
      if (created) await emit('quote.created', quoteView(req, quote));
      return send(res, created ? 201 : 200, {data: quoteView(req, quote)});
    }
  } else if (!action) {
    if (method === 'GET') return send(res, 200, {data: quoteView(req, find(await readDb(), 'quotes', id))});
    if (method === 'PATCH') {
      const input = await readJson(req);
      const quote = await mutate((db) => updateQuote(db, id, input));
      await emit('quote.updated', quoteView(req, quote));
      return send(res, 200, {data: quoteView(req, quote)});
    }
    if (method === 'DELETE') {
      await mutate((db) => {
        find(db, 'quotes', id);
        db.quotes = db.quotes.filter((x) => x.id !== id);
      });
      return send(res, 200, {ok: true});
    }
  } else if (method === 'GET' && (action === 'pdf' || action === 'html')) {
    const db = await readDb();
    const quote = find(db, 'quotes', id);
    const html = await quoteHtml(quote, settingsView(db.settings));
    if (action === 'html') return sendHtml(res, html);
    return sendFile(res, await htmlToPdf(html), 'application/pdf', `quote-${quote.number}.pdf`);
  } else if (method === 'POST' && action === 'duplicate') {
    const quote = await mutate((db) => {
      const {id: _, number, token, createdAt, updatedAt, signature, views, viewedAt, externalId, runs, ...copy} = find(db, 'quotes', id);
      return createQuote(db, {...copy, status: 'draft', date: today(), expiry: ''}).quote;
    });
    return send(res, 201, {data: quoteView(req, quote)});
  } else if (method === 'POST' && action === 'save-as-template') {
    const input = await readJson(req);
    const template = await mutate((db) => {
      const quote = find(db, 'quotes', id);
      const saved = record(pick(shapes.template, {...quote, name: input.name || quote.title}));
      db.templates.unshift(saved);
      return saved;
    });
    return send(res, 201, {data: template});
  } else if (method === 'POST' && action === 'mark-sent') {
    const quote = await mutate((db) => {
      const found = find(db, 'quotes', id);
      if (!found.signature) Object.assign(found, {status: found.requireSignature ? 'awaiting_signature' : 'to_send', sentAt: now()});
      return found;
    });
    return send(res, 200, {data: quoteView(req, quote)});
  }
  throw fail(405, 'Method not allowed');
}

function stats(db) {
  const sum = (list) => list.reduce((total, q) => total + totals(q).total, 0);
  const by = (status) => db.quotes.filter((q) => q.status === status);
  return {
    quotes: db.quotes.length,
    savedAmount: sum(db.quotes),
    signed: by('signed').length,
    signedAmount: sum(by('signed')),
    awaiting: by('awaiting_signature').length,
    awaitingAmount: sum(by('awaiting_signature')),
    conversion: db.quotes.length ? Math.round((by('signed').length / db.quotes.length) * 1000) / 10 : 0,
  };
}

export async function quoteStats(req, res) {
  if (req.method !== 'GET') throw fail(404, 'Not found');
  return send(res, 200, {data: stats(await readDb())});
}

export async function previewQuote(req, res, [kind]) {
  if (kind !== 'quote' || req.method !== 'POST') throw fail(404, 'Not found');
  const input = await readJson(req);
  const db = await readDb();
  const draft = {...pick(shapes.quote, input), number: input.number, signature: undefined};
  return sendHtml(res, await quoteHtml(draft, settingsView(db.settings)));
}
