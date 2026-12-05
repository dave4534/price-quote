// Documents to send and sign, and their rendered or uploaded PDF file.
import {hashPassword, randomToken} from '../auth.js';
import {send, sendFile, sendHtml} from '../http.js';
import {htmlToPdf} from '../pdf.js';
import {find, now, record} from '../records.js';
import {documentHtml} from '../render.js';
import {fail, pick, shapes} from '../schema.js';
import {getFile, mutate, readDb} from '../store.js';
import {documentView, settingsView} from '../views.js';
import {crud} from './crud.js';

function prepareDocument(db, doc, input) {
  doc.token ||= randomToken();
  doc.status ||= 'draft';
  doc.views ||= 0;
  const contact = db.contacts.find((c) => c.id === doc.contactId);
  if (contact && !doc.recipient?.name) doc.recipient = {name: contact.name, phone: contact.phone, email: contact.email};
  if (input.password) doc.passwordHash = hashPassword(String(input.password).slice(0, 100));
  if (input.password === '') delete doc.passwordHash;
}

export async function documents(req, res, parts) {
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

export async function sendDocumentFile(res, doc, settings) {
  const name = `${doc.title || 'document'}.pdf`;
  if (doc.kind === 'pdf') {
    const file = await getFile(doc.signedFileId || doc.fileId);
    if (!file) throw fail(404, 'This document has no file');
    return sendFile(res, file.buffer, 'application/pdf', name, true);
  }
  return sendFile(res, await htmlToPdf(await documentHtml(doc, settings)), 'application/pdf', name, true);
}
