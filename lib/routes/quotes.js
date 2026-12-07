// Quotes, their decision runs, dashboard stats and the unsaved-quote preview.
import {totals} from '../../shared/model.js';
import * as data from '../data/index.js';
import {fail, readJson, send, sendFile, sendHtml} from '../http.js';
import {htmlToPdf} from '../pdf.js';
import {quoteHtml} from '../render.js';
import {pick, shapes} from '../schema.js';
import {quoteView, settingsView} from '../views.js';
import {emit} from '../webhooks.js';

async function quoteRuns(req, res, ctx, id, [runId, sub, index]) {
  if (!runId) {
    if (req.method === 'GET') return send(res, 200, {data: await data.runs.list(ctx, id)});
    if (req.method === 'POST') {
      const input = await readJson(req);
      return send(res, 201, {data: await data.runs.add(ctx, id, pick(shapes.decisionRun, input))});
    }
  } else if (req.method === 'PATCH' && sub === 'flags' && index != null) {
    const {status} = await readJson(req);
    if (!['open', 'checked'].includes(status)) throw fail(422, 'status must be open or checked');
    const run = await data.runs.setFlag(ctx, id, runId, Number(index), status);
    if (!run) throw fail(404, 'Not found');
    return send(res, 200, {data: run});
  }
  throw fail(405, 'Method not allowed');
}

export async function quotes(req, res, [id, action, ...more]) {
  const method = req.method;
  const ctx = data.contextOf(req);
  if (id && action === 'runs') return quoteRuns(req, res, ctx, id, more);
  if (!id) {
    if (method === 'GET') {
      const {status, contactId, q, externalId} = req.query;
      const found = await data.quotes.list(ctx, {status, contactId, q, externalId});
      return send(res, 200, {data: found.map((x) => quoteView(req, x))});
    }
    if (method === 'POST') {
      const input = await readJson(req);
      const {quote, created} = await data.quotes.create(ctx, input);
      if (created) await emit(ctx, 'quote.created', quoteView(req, quote));
      return send(res, created ? 201 : 200, {data: quoteView(req, quote)});
    }
  } else if (!action) {
    if (method === 'GET') return send(res, 200, {data: quoteView(req, await data.quotes.get(ctx, id))});
    if (method === 'PATCH') {
      const input = await readJson(req);
      const quote = await data.quotes.update(ctx, id, input);
      await emit(ctx, 'quote.updated', quoteView(req, quote));
      return send(res, 200, {data: quoteView(req, quote)});
    }
    if (method === 'DELETE') {
      await data.quotes.remove(ctx, id);
      return send(res, 200, {ok: true});
    }
  } else if (method === 'GET' && (action === 'pdf' || action === 'html')) {
    const quote = await data.quotes.get(ctx, id);
    const html = await quoteHtml(quote, settingsView(await data.settings.get(ctx)));
    if (action === 'html') return sendHtml(res, html);
    return sendFile(res, await htmlToPdf(html), 'application/pdf', `quote-${quote.number}.pdf`);
  } else if (method === 'POST' && action === 'duplicate') {
    return send(res, 201, {data: quoteView(req, await data.quotes.duplicate(ctx, id))});
  } else if (method === 'POST' && action === 'save-as-template') {
    const input = await readJson(req);
    return send(res, 201, {data: await data.quotes.saveAsTemplate(ctx, id, input.name)});
  } else if (method === 'POST' && action === 'mark-sent') {
    return send(res, 200, {data: quoteView(req, await data.quotes.markSent(ctx, id))});
  }
  throw fail(405, 'Method not allowed');
}

function stats(quotes) {
  const sum = (list) => list.reduce((total, q) => total + totals(q).total, 0);
  const by = (status) => quotes.filter((q) => q.status === status);
  return {
    quotes: quotes.length,
    savedAmount: sum(quotes),
    signed: by('signed').length,
    signedAmount: sum(by('signed')),
    awaiting: by('awaiting_signature').length,
    awaitingAmount: sum(by('awaiting_signature')),
    conversion: quotes.length ? Math.round((by('signed').length / quotes.length) * 1000) / 10 : 0,
  };
}

export async function quoteStats(req, res) {
  if (req.method !== 'GET') throw fail(404, 'Not found');
  return send(res, 200, {data: stats(await data.quotes.list(data.contextOf(req)))});
}

export async function previewQuote(req, res, [kind]) {
  if (kind !== 'quote' || req.method !== 'POST') throw fail(404, 'Not found');
  const input = await readJson(req);
  const draft = {...pick(shapes.quote, input), number: input.number, signature: undefined};
  return sendHtml(res, await quoteHtml(draft, settingsView(await data.settings.get(data.contextOf(req))), {cards: input.cards === true}));
}
