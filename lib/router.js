import {totals} from '../shared/model.js';
import {authRoutes, usersRoutes} from './accounts.js';
import {hashPassword, looksSignedIn, randomToken, resolveAuth, verifyHash} from './auth.js';
import {MAX_BODY, clientIp, publicBase, readBody, readJson, send, sendFile, sendHtml} from './http.js';
import {openapi} from './openapi.js';
import {htmlToPdf, stampPdf} from './pdf.js';
import {find, now, record, today} from './records.js';
import {documentHtml, quoteHtml} from './render.js';
import {fail, pick, shapes} from './schema.js';
import {getFile, mutate, putFile, readDb, removeFile} from './store.js';
import {documentView, publicSettings, quoteView, settingsView} from './views.js';
import {emit} from './webhooks.js';
import {contacts} from './routes/contacts.js';
import {crud} from './routes/crud.js';
import {previewQuote, quoteStats, quotes} from './routes/quotes.js';

function prepareCard(db, card) {
  card.slug ||= `card-${randomToken(5).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (db.cards.some((c) => c.id !== card.id && c.slug === card.slug)) throw fail(409, 'This card address is already taken');
  card.stats ||= {views: 0, call: 0, whatsapp: 0, save: 0, email: 0, website: 0};
  if (card.isPrimary) for (const other of db.cards) if (other.id !== card.id) other.isPrimary = false;
}

function prepareDocument(db, doc, input) {
  doc.token ||= randomToken();
  doc.status ||= 'draft';
  doc.views ||= 0;
  const contact = db.contacts.find((c) => c.id === doc.contactId);
  if (contact && !doc.recipient?.name) doc.recipient = {name: contact.name, phone: contact.phone, email: contact.email};
  if (input.password) doc.passwordHash = hashPassword(String(input.password).slice(0, 100));
  if (input.password === '') delete doc.passwordHash;
}

async function documents(req, res, parts) {
  const [id, action] = parts;
  if (id && req.method === 'PATCH' && !action) {
    if (find(await readDb(), 'documents', id).signature) throw fail(409, 'A signed document cannot be edited');
  }
  if (!action) return crud(req, res, 'documents', shapes.document, parts, {view: documentView, prepare: prepareDocument});
  const db = await readDb();
  const doc = find(db, 'documents', id);
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await documentHtml(doc, settingsView(db.settings)));
  if (req.method === 'GET' && action === 'file') return sendDocumentFile(res, doc, settingsView(db.settings));
  if (req.method === 'POST' && action === 'mark-sent') {
    const saved = await mutate((fresh) => {
      const entry = find(fresh, 'documents', id);
      if (!entry.signature) Object.assign(entry, {status: 'sent', sentAt: now()});
      return entry;
    });
    return send(res, 200, {data: documentView(req, saved)});
  }
  if (req.method === 'POST' && (action === 'duplicate' || action === 'save-as-template')) {
    const saved = await mutate((fresh) => {
      const source = find(fresh, 'documents', id);
      const entry = record(pick(shapes.document, {...source, isTemplate: action === 'save-as-template'}));
      if (entry.isTemplate) Object.assign(entry, {contactId: '', recipient: {name: '', phone: '', email: ''}, dueDate: ''});
      prepareDocument(fresh, entry, {});
      fresh.documents.unshift(entry);
      return entry;
    });
    return send(res, 201, {data: documentView(req, saved)});
  }
  throw fail(405, 'Method not allowed');
}

async function sendDocumentFile(res, doc, settings) {
  const name = `${doc.title || 'document'}.pdf`;
  if (doc.kind === 'pdf') {
    const file = await getFile(doc.signedFileId || doc.fileId);
    if (!file) throw fail(404, 'This document has no file');
    return sendFile(res, file.buffer, 'application/pdf', name, true);
  }
  return sendFile(res, await htmlToPdf(await documentHtml(doc, settings)), 'application/pdf', name, true);
}

/* ------------------------------------------------------------------- files */

const fileKinds = {
  'image/png': (b) => b.subarray(0, 4).toString('hex') === '89504e47',
  'image/jpeg': (b) => b.subarray(0, 3).toString('hex') === 'ffd8ff',
  'image/webp': (b) => b.subarray(8, 12).toString() === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-',
};

async function files(req, res, [id]) {
  if (req.method === 'POST' && !id) {
    const type = String(req.query.type || '');
    const buffer = await readBody(req);
    if (buffer.length > MAX_BODY) throw fail(413, 'The upload is larger than 4 MB');
    if (!fileKinds[type]?.(buffer)) throw fail(415, 'Upload a PNG, JPEG, WebP or PDF file');
    const fileId = randomToken();
    await putFile(fileId, buffer, type);
    return send(res, 201, {data: {id: fileId}});
  }
  if (req.method === 'GET' && id) {
    const file = await getFile(id);
    if (!file) throw fail(404, 'Not found');
    return sendFile(res, file.buffer, file.contentType, id, true);
  }
  if (req.method === 'DELETE' && id) {
    await removeFile(id);
    return send(res, 200, {ok: true});
  }
  throw fail(405, 'Method not allowed');
}

/* ------------------------------------------------------------------ public */

const signatureImage = (value) => {
  if (typeof value !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value) || value.length > 300000) {
    throw fail(422, 'A signature is required');
  }
  return value;
};

const signerName = (value) => {
  const name = String(value || '').trim().slice(0, 200);
  if (!name) throw fail(422, 'The signer name is required');
  return name;
};

async function publicQuote(req, res, [token, action]) {
  const db = await readDb();
  const quote = db.quotes.find((q) => q.token === token);
  if (!quote) throw fail(404, 'This link is not valid');
  const settings = settingsView(db.settings);
  const view = (q) => {
    const primary = db.cards.find((c) => c.isPrimary);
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
      cardSlug: primary?.slug || null,
    };
  };
  // The owner previewing their own link should not count as a customer view.
  const owner = looksSignedIn(req);
  if (req.method === 'GET' && !action) {
    if (!owner) {
      const saved = await mutate((fresh) => {
        const q = fresh.quotes.find((x) => x.token === token);
        q.views = (q.views || 0) + 1;
        q.viewedAt = now();
        return q;
      });
      if (saved.views === 1) await emit('quote.viewed', quoteView(req, saved));
    }
    return send(res, 200, {data: view(quote)});
  }
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await quoteHtml(quote, settings));
  if (req.method === 'GET' && action === 'pdf') {
    return sendFile(res, await htmlToPdf(await quoteHtml(quote, settings)), 'application/pdf', `quote-${quote.number}.pdf`);
  }
  if (req.method === 'POST' && (action === 'sign' || action === 'decline')) {
    const input = await readJson(req);
    const saved = await mutate((fresh) => {
      const q = fresh.quotes.find((x) => x.token === token);
      if (q.signature) throw fail(409, 'This quote is already signed');
      if (q.expiry && q.expiry < today()) throw fail(409, 'This quote has expired');
      if (action === 'decline') {
        Object.assign(q, {status: 'declined', declinedAt: now()});
      } else {
        if (!q.requireSignature) throw fail(409, 'This quote does not ask for a signature');
        q.signature = {name: signerName(input.name), image: signatureImage(input.signature), at: now(), ip: clientIp(req)};
        q.status = 'signed';
      }
      return q;
    });
    await emit(action === 'sign' ? 'quote.signed' : 'quote.declined', quoteView(req, {...saved, signature: saved.signature && {name: saved.signature.name, at: saved.signature.at}}));
    return send(res, 200, {data: view(saved)});
  }
  throw fail(405, 'Method not allowed');
}

async function publicDocument(req, res, [token, action]) {
  const db = await readDb();
  const doc = db.documents.find((d) => d.token === token && !d.isTemplate);
  if (!doc) throw fail(404, 'This link is not valid');
  const settings = settingsView(db.settings);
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
      const saved = await mutate((fresh) => {
        const d = fresh.documents.find((x) => x.token === token);
        d.views = (d.views || 0) + 1;
        d.viewedAt = now();
        return d;
      });
      if (saved.views === 1) await emit('document.viewed', {id: saved.id, title: saved.title});
    }
    return send(res, 200, {data: view(doc)});
  }
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await documentHtml(doc, settings));
  if (req.method === 'GET' && action === 'file') return sendDocumentFile(res, doc, settings);
  if (req.method === 'POST' && action === 'sign') {
    const input = await readJson(req);
    if (doc.signature) throw fail(409, 'This document is already signed');
    if (!doc.requireSignature) throw fail(409, 'This document does not ask for a signature');
    const signature = {name: signerName(input.name), image: signatureImage(input.signature), at: now(), ip: clientIp(req)};
    let signedFileId;
    if (doc.kind === 'pdf') {
      const source = await getFile(doc.fileId);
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
      signedFileId = randomToken();
      await putFile(signedFileId, stamped, 'application/pdf');
    }
    const saved = await mutate((fresh) => {
      const d = fresh.documents.find((x) => x.token === token);
      if (d.signature) throw fail(409, 'This document is already signed');
      Object.assign(d, {signature, signedFileId, status: 'signed', updatedAt: now()});
      return d;
    });
    await emit('document.signed', {id: saved.id, title: saved.title, signerName: signature.name, signedAt: signature.at});
    return send(res, 200, {data: view(saved)});
  }
  throw fail(405, 'Method not allowed');
}

const CARD_EVENTS = ['call', 'whatsapp', 'save', 'email', 'website'];

async function publicCard(req, res, [slug, action, arg]) {
  const db = await readDb();
  const card = db.cards.find((c) => c.slug === slug);
  if (!card) throw fail(404, 'This card does not exist');
  const bump = (key) =>
    mutate((fresh) => {
      const c = fresh.cards.find((x) => x.slug === slug);
      c.stats[key] = (c.stats[key] || 0) + 1;
    });
  if (req.method === 'GET' && !action) {
    if (!looksSignedIn(req)) await bump('views');
    const {id, stats, createdAt, updatedAt, isPrimary, ...visible} = card;
    return send(res, 200, {data: visible});
  }
  if (req.method === 'GET' && action === 'image') {
    // Only images this card actually references are readable without signing in.
    if (![card.logoId, card.coverId, ...(card.galleryIds || [])].includes(arg)) throw fail(404, 'Not found');
    const file = await getFile(arg);
    if (!file) throw fail(404, 'Not found');
    return sendFile(res, file.buffer, file.contentType, arg, true);
  }
  if (req.method === 'GET' && action === 'vcard') {
    const clean = (v) => String(v || '').replace(/[\r\n]+/g, ' ').replace(/([,;\\])/g, '\\$1');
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

async function route(req, res) {
  const url = new URL(req.url, 'http://local');
  const rewritten = url.searchParams.get('__path');
  const path = rewritten != null ? rewritten : url.pathname.replace(/^\/api\/?/, '');
  url.searchParams.delete('__path');
  req.query = Object.fromEntries(url.searchParams);
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  const [area, ...rest] = parts;

  if (area === 'openapi.json') return send(res, 200, openapi(publicBase(req)));

  // Browsers send Origin on cross-site writes; refuse any that is not this site.
  if (req.method !== 'GET' && req.headers.origin && !req.headers.authorization) {
    let host = '';
    try {
      host = new URL(req.headers.origin).host;
    } catch {}
    if (host !== req.headers.host) throw fail(403, 'Cross-origin requests are not allowed');
  }

  if (area === 'auth') return authRoutes(req, res, rest, {send, readJson});

  if (area === 'public') {
    const [kind, ...args] = rest;
    if (kind === 'quotes') return publicQuote(req, res, args);
    if (kind === 'documents') return publicDocument(req, res, args);
    if (kind === 'cards') return publicCard(req, res, args);
    throw fail(404, 'Not found');
  }

  if (area !== 'v1') throw fail(404, 'Not found');
  const auth = resolveAuth(req, (await readDb()).users || []);
  if (!auth) throw fail(401, 'Sign in, or send Authorization: Bearer <API key>');
  const [resource, ...args] = rest;

  if (resource === 'users') return usersRoutes(req, res, args, auth, {send, readJson});

  if (resource === 'quotes') return quotes(req, res, args);
  if (resource === 'templates') return crud(req, res, 'templates', shapes.template, args);
  if (resource === 'cards') return crud(req, res, 'cards', shapes.card, args, {prepare: prepareCard});
  if (resource === 'documents') return documents(req, res, args);
  if (resource === 'files') return files(req, res, args);
  if (resource === 'contacts') return contacts(req, res, args);
  if (resource === 'stats') return quoteStats(req, res);
  if (resource === 'preview') return previewQuote(req, res, args);
  if (resource === 'settings') {
    if (req.method === 'PATCH') {
      const input = await readJson(req);
      await mutate((db) => {
        Object.assign(db.settings, pick(shapes.settings, input, {partial: true}));
        if (db.settings.webhookUrl) db.settings.webhookSecret ||= randomToken(24);
      });
    } else if (req.method !== 'GET') throw fail(405, 'Method not allowed');
    return send(res, 200, {data: settingsView((await readDb()).settings)});
  }
  throw fail(404, 'Not found');
}

export default async function handler(req, res) {
  try {
    await route(req, res);
  } catch (error) {
    if (!error.status) console.error(error);
    if (!res.headersSent) send(res, error.status || 500, {error: error.status ? error.message : 'Something went wrong on the server'});
  }
}
