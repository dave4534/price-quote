// Documents to send and sign, and their rendered or uploaded PDF file.
import * as data from '../data/index.js';
import {fail, send, sendFile, sendHtml} from '../http.js';
import {htmlToPdf} from '../pdf.js';
import {documentHtml} from '../render.js';
import {shapes} from '../schema.js';
import {documentView, settingsView} from '../views.js';
import {crud} from './crud.js';

export async function documents(req, res, parts) {
  const [id, action] = parts;
  if (!action) return crud(req, res, data.documents, shapes.document, parts, {view: documentView});
  const ctx = data.contextOf(req);
  const doc = await data.documents.get(ctx, id);
  if (req.method === 'GET' && action === 'html') return sendHtml(res, await documentHtml(doc, settingsView(await data.settings.get(ctx))));
  if (req.method === 'GET' && action === 'file') return sendDocumentFile(ctx, res, doc, settingsView(await data.settings.get(ctx)));
  if (req.method === 'POST' && action === 'mark-sent')
    return send(res, 200, {data: documentView(req, await data.documents.markSent(ctx, id))});
  if (req.method === 'POST' && (action === 'duplicate' || action === 'save-as-template')) {
    const saved = await data.documents.duplicate(ctx, id, {asTemplate: action === 'save-as-template'});
    return send(res, 201, {data: documentView(req, saved)});
  }
  throw fail(405, 'Method not allowed');
}

export async function sendDocumentFile(ctx, res, doc, settings) {
  const name = `${doc.title || 'document'}.pdf`;
  if (doc.kind === 'pdf') {
    const file = await data.files.get(ctx, doc.signedFileId || doc.fileId);
    if (!file) throw fail(404, 'This document has no file');
    return sendFile(res, file.buffer, 'application/pdf', name, true);
  }
  return sendFile(res, await htmlToPdf(await documentHtml(doc, settings)), 'application/pdf', name, true);
}
