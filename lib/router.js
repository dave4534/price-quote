// The one API entry point: parses the URL, refuses cross-site writes, checks sign-in
// for /v1, and hands each request to its area's module in lib/routes.
import {resolveAuth} from './auth.js';
import {checkCron, runBackup} from './backup.js';
import {fail, publicBase, send} from './http.js';
import {openapi} from './openapi.js';
import {readUsers} from './user-store.js';
import {authRoutes} from './routes/auth.js';
import {cards} from './routes/cards.js';
import {contacts} from './routes/contacts.js';
import {documents} from './routes/documents.js';
import {files} from './routes/files.js';
import {publicCard, publicDocument, publicQuote} from './routes/public.js';
import {previewQuote, quoteStats, quotes} from './routes/quotes.js';
import {settings} from './routes/settings.js';
import {templates} from './routes/templates.js';
import {meRoutes, usersRoutes} from './routes/users.js';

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

  if (area === 'cron') {
    checkCron(req);
    if (rest[0] === 'backup' && req.method === 'GET') return send(res, 200, {data: await runBackup()});
    throw fail(404, 'Not found');
  }

  if (area === 'auth') return authRoutes(req, res, rest);

  if (area === 'public') {
    const [kind, ...args] = rest;
    if (kind === 'quotes') return publicQuote(req, res, args);
    if (kind === 'documents') return publicDocument(req, res, args);
    if (kind === 'cards') return publicCard(req, res, args);
    throw fail(404, 'Not found');
  }

  if (area !== 'v1') throw fail(404, 'Not found');
  const auth = resolveAuth(req, (await readUsers()).users);
  if (!auth) throw fail(401, 'Sign in, or send Authorization: Bearer <API key>');
  const [resource, ...args] = rest;

  if (resource === 'users') return usersRoutes(req, res, args, auth);
  if (resource === 'me') return meRoutes(req, res, args, auth);

  if (resource === 'quotes') return quotes(req, res, args);
  if (resource === 'templates') return templates(req, res, args);
  if (resource === 'cards') return cards(req, res, args);
  if (resource === 'documents') return documents(req, res, args);
  if (resource === 'files') return files(req, res, args);
  if (resource === 'contacts') return contacts(req, res, args);
  if (resource === 'stats') return quoteStats(req, res);
  if (resource === 'preview') return previewQuote(req, res, args);
  if (resource === 'settings') return settings(req, res);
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
