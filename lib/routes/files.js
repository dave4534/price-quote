// Uploaded images and PDFs, checked by their first bytes.
import {randomToken} from '../auth.js';
import {MAX_BODY, readBody, send, sendFile} from '../http.js';
import {fail} from '../schema.js';
import {getFile, putFile, removeFile} from '../store.js';

const fileKinds = {
  'image/png': (b) => b.subarray(0, 4).toString('hex') === '89504e47',
  'image/jpeg': (b) => b.subarray(0, 3).toString('hex') === 'ffd8ff',
  'image/webp': (b) => b.subarray(8, 12).toString() === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString() === '%PDF-',
};

export async function files(req, res, [id]) {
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
