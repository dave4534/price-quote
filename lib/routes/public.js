// Customer-facing pages reached by link, without signing in: quotes, documents and business cards.
import {totals} from '../../shared/model.js';
import {looksSignedIn, verifyHash} from '../auth.js';
import * as data from '../data/index.js';
import {signatureImage, signerName} from '../data/rules.js';
import {clientIp, readJson, send, sendFile, sendHtml} from '../http.js';
import {htmlToPdf, stampPdf} from '../pdf.js';
import {now, today} from '../records.js';
import {documentHtml, quoteHtml} from '../render.js';
import {fail} from '../schema.js';
import {publicSettings, quoteView, settingsView} from '../views.js';
import {emit} from '../webhooks.js';
import {sendDocumentFile} from './documents.js';

export async function publicQuote(req, res, [token, action]) {
  const found = await data.publicLinks.quote(token);
  if (!found) throw fail(404, 'This link is not valid');
  const {ctx, quote, cardSlug} = found;
  const settings = settingsView(found.settings);
  const view = (q) => {
    return {
      number: q.number,
      title: q.title,
      status: q.status,
      total: totals(q).total,
      requireSignature: q.requireSignature,
      signedAt: q.signature?.at || null,
      expired: Boolean(q.expiry && q.expiry < today()),
      customerName: q.customer?.name || '',
      business: publicSettings(settings),
      cardSlug,
    };
  };
  // The owner previewing their own link should not count as a customer view.
  const owner = looksSignedIn(req);
  if (req.method === 'GET' && !action) {
    if (!owner) {
      const saved = await data.publicLinks.quoteViewed(ctx, token);
      if (saved.views === 1) await emit(ctx, 'quote.viewed', quoteView(req, saved));
    }
    return send(res, 200, {data: view(quote)});
  }
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await quoteHtml(quote, settings));
  if (req.method === 'GET' && action === 'pdf') {
    return sendFile(res, await htmlToPdf(await quoteHtml(quote, settings)), 'application/pdf', `quote-${quote.number}.pdf`);
  }
  if (req.method === 'POST' && (action === 'sign' || action === 'decline')) {
    const input = await readJson(req);
    const saved = await data.publicLinks.respondToQuote(ctx, token, action, input, clientIp(req));
    await emit(
      ctx,
      action === 'sign' ? 'quote.signed' : 'quote.declined',
      quoteView(req, {...saved, signature: saved.signature && {name: saved.signature.name, at: saved.signature.at}}),
    );
    return send(res, 200, {data: view(saved)});
  }
  throw fail(405, 'Method not allowed');
}

export async function publicDocument(req, res, [token, action]) {
  const found = await data.publicLinks.document(token);
  if (!found) throw fail(404, 'This link is not valid');
  const {ctx, doc} = found;
  const settings = settingsView(found.settings);
  if (doc.passwordHash && !verifyHash(req.headers['x-document-password'] || '', doc.passwordHash)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    throw fail(401, 'A password is required');
  }
  const view = (d) => ({
    title: d.title,
    intro: d.intro,
    kind: d.kind,
    requireSignature: d.requireSignature,
    fields: d.fields || [],
    status: d.status,
    signedAt: d.signature?.at || null,
    recipientName: d.recipient?.name || '',
    business: publicSettings(settings),
  });
  if (req.method === 'GET' && !action) {
    if (!looksSignedIn(req)) {
      const saved = await data.publicLinks.documentViewed(ctx, token);
      if (saved.views === 1) await emit(ctx, 'document.viewed', {id: saved.id, title: saved.title});
    }
    return send(res, 200, {data: view(doc)});
  }
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await documentHtml(doc, settings));
  if (req.method === 'GET' && action === 'file') return sendDocumentFile(ctx, res, doc, settings);
  if (req.method === 'POST' && action === 'sign') {
    const input = await readJson(req);
    if (doc.signature) throw fail(409, 'This document is already signed');
    if (!doc.requireSignature) throw fail(409, 'This document does not ask for a signature');
    const signature = {name: signerName(input.name), image: signatureImage(input.signature), at: now(), ip: clientIp(req)};
    let signedFileId;
    if (doc.kind === 'pdf') {
      const source = await data.files.get(ctx, doc.fileId);
      if (!source) throw fail(404, 'This document has no file');
      const values = {};
      for (const field of doc.fields || []) {
        const value = input.values?.[field.id];
        if (!value) throw fail(422, 'Fill in every field before signing');
        values[field.id] = signatureImage(value);
      }
      const stamped = await stampPdf(source.buffer, {
        fields: doc.fields || [],
        values,
        signature: signature.image,
        record: {id: doc.id, at: signature.at, ip: signature.ip},
      });
      signedFileId = await data.files.put(ctx, stamped, 'application/pdf');
    }
    const saved = await data.publicLinks.signDocument(ctx, token, {signature, signedFileId, status: 'signed'});
    await emit(ctx, 'document.signed', {id: saved.id, title: saved.title, signerName: signature.name, signedAt: signature.at});
    return send(res, 200, {data: view(saved)});
  }
  throw fail(405, 'Method not allowed');
}

const CARD_EVENTS = ['call', 'whatsapp', 'save', 'email', 'website'];

export async function publicCard(req, res, [slug, action, arg]) {
  const found = await data.publicLinks.card(slug);
  if (!found) throw fail(404, 'This card does not exist');
  const {ctx, card} = found;
  const bump = (key) => data.publicLinks.cardEvent(ctx, slug, key);
  if (req.method === 'GET' && !action) {
    if (!looksSignedIn(req)) await bump('views');
    const {id, stats, createdAt, updatedAt, isPrimary, ...visible} = card;
    return send(res, 200, {data: visible});
  }
  if (req.method === 'GET' && action === 'image') {
    // Only images this card actually references are readable without signing in.
    if (![card.logoId, card.coverId, ...(card.galleryIds || [])].includes(arg)) throw fail(404, 'Not found');
    const file = await data.files.get(ctx, arg);
    if (!file) throw fail(404, 'Not found');
    return sendFile(res, file.buffer, file.contentType, arg, true);
  }
  if (req.method === 'GET' && action === 'vcard') {
    const clean = (v) =>
      String(v || '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/([,;\\])/g, '\\$1');
    const rows = ['BEGIN:VCARD', 'VERSION:3.0', `FN:${clean(card.name)}`, `ORG:${clean(card.name)}`];
    if (card.phone) rows.push(`TEL;TYPE=WORK,VOICE:${clean(card.phone)}`);
    if (card.email) rows.push(`EMAIL:${clean(card.email)}`);
    if (card.website) rows.push(`URL:${clean(card.website)}`);
    if (card.address) rows.push(`ADR;TYPE=WORK:;;${clean(card.address)};;;;`);
    rows.push('END:VCARD');
    return sendFile(res, rows.join('\r\n'), 'text/vcard; charset=utf-8', `${card.name || 'contact'}.vcf`);
  }
  if (req.method === 'POST' && action === 'event') {
    const {type} = await readJson(req);
    if (CARD_EVENTS.includes(type)) await bump(type);
    return send(res, 200, {ok: true});
  }
  throw fail(405, 'Method not allowed');
}
