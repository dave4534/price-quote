// Request and response helpers shared by every route module.

/** An error that becomes an HTTP response with this status and message. */
export const fail = (status, message) => Object.assign(new Error(message), {status});

export const MAX_BODY = 4 * 1024 * 1024;

export const clientIp = (req) =>
  String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '')
    .split(',')[0]
    .trim();

export const publicBase = (req) => `${(req.headers['x-forwarded-proto'] || 'http').split(',')[0]}://${req.headers.host}`;

export async function readBody(req) {
  let parsed;
  try {
    parsed = req.body;
  } catch {
    throw fail(400, 'The request body is not valid JSON');
  }
  if (parsed !== undefined) {
    if (Buffer.isBuffer(parsed)) return parsed;
    return Buffer.from(typeof parsed === 'string' ? parsed : JSON.stringify(parsed));
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw fail(413, 'The upload is larger than 4 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.length) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw fail(400, 'The request body is not valid JSON');
  }
}

export function send(res, status, body, headers = {}) {
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  if (Buffer.isBuffer(body) || typeof body === 'string') return res.end(body);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  return res.end(JSON.stringify(body));
}

export const sendHtml = (res, html) =>
  send(res, 200, html, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy':
      "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox allow-popups allow-same-origin",
  });

export const sendFile = (res, buffer, contentType, name, inline = false) =>
  send(res, 200, buffer, {
    'Content-Type': contentType,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name)}`,
  });
