// Sign-in: per-person accounts (email + password, or Google), then a second factor
// from an authenticator app (TOTP, RFC 6238). Automations use the API key instead.
import {createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, scryptSync, timingSafeEqual} from 'node:crypto';

const DAY = 86400000;
const SESSION = 'qd_session'; // signed in
const PENDING = 'qd_pending'; // first factor passed, second factor still owed
const TRUST = 'qd_trust'; // "remember this device" for the second factor
const OAUTH = 'qd_oauth'; // Google sign-in state

const appPassword = () => process.env.APP_PASSWORD || '';
const apiKey = () => process.env.API_KEY || '';
const secret = () => process.env.SESSION_SECRET || `${appPassword()}:${apiKey()}`;

export function safeEqual(a, b) {
  const left = createHmac('sha256', 'cmp').update(String(a)).digest();
  const right = createHmac('sha256', 'cmp').update(String(b)).digest();
  return timingSafeEqual(left, right);
}

const sign = (value) => createHmac('sha256', secret()).update(value).digest('base64url');

export const randomToken = (bytes = 18) => randomBytes(bytes).toString('base64url');

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

export function verifyHash(password, stored) {
  const [salt, hash] = String(stored || '').split(':');
  if (!salt || !hash) return false;
  return safeEqual(scryptSync(String(password), salt, 32).toString('hex'), hash);
}

/** The old single shared password. Only accepted while no accounts exist. */
export function checkPassword(password) {
  return Boolean(appPassword()) && safeEqual(password, appPassword());
}

export const isApiRequest = (req) => {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') && Boolean(apiKey()) && safeEqual(header.slice(7).trim(), apiKey());
};

/* ----------------------------------------------------------------- cookies */

const isHttps = (req) => (req.headers['x-forwarded-proto'] || '').includes('https');

function cookie(req, name, value, maxAgeSeconds, sameSite = 'Lax') {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAgeSeconds}${isHttps(req) ? '; Secure' : ''}`;
}

function seal(name, payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(`${name}:${body}`)}`;
}

function unseal(req, name) {
  const match = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  if (!match) return null;
  const [body, mac] = match[1].split('.');
  if (!body || !mac || !safeEqual(mac, sign(`${name}:${body}`))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return payload.e > Date.now() ? payload : null;
  } catch {
    return null;
  }
}

const SESSION_DAYS = 14;

export const sessionCookie = (req, user) =>
  cookie(
    req,
    SESSION,
    seal(SESSION, {u: user ? user.id : 'legacy', v: user?.sessionVersion || 0, e: Date.now() + SESSION_DAYS * DAY}),
    SESSION_DAYS * 86400,
  );
export const pendingCookie = (req, user, stage) =>
  cookie(req, PENDING, seal(PENDING, {u: user.id, v: user.sessionVersion || 0, s: stage, e: Date.now() + 15 * 60000}), 15 * 60);
export const trustCookie = (req, user) =>
  cookie(req, TRUST, seal(TRUST, {u: user.id, v: user.sessionVersion || 0, e: Date.now() + 30 * DAY}), 30 * 86400);
// Google returns with a top-level cross-site redirect, so this one must be SameSite=Lax (the default above works).
export const oauthCookie = (req, state) => cookie(req, OAUTH, seal(OAUTH, {...state, e: Date.now() + 10 * 60000}), 600);

export const clearCookie = (req, name) => cookie(req, name, '', 0);
export const COOKIES = {SESSION, PENDING, TRUST, OAUTH};

export const readSession = (req) => unseal(req, SESSION);
export const readPending = (req) => unseal(req, PENDING);
export const readOauth = (req) => unseal(req, OAUTH);
export const readTrust = (req, user) => {
  const trust = unseal(req, TRUST);
  return Boolean(trust && trust.u === user.id && trust.v === (user.sessionVersion || 0));
};

/** A signed, unexpired session cookie, without checking the account. Used only to skip view counting. */
export const looksSignedIn = (req) => Boolean(readSession(req));

/**
 * A test copy without QuoteDesk sign-in: OPEN_ACCESS=1 on a Vercel preview (still behind
 * Vercel's own login) or on a local dev server. Never honoured in production.
 */
export const openAccess = () => process.env.OPEN_ACCESS === '1' && (process.env.VERCEL_ENV === 'preview' || !process.env.VERCEL);
const TEST_USER = {id: 'test', email: 'test@quotedesk.test', name: 'בדיקה', role: 'admin', totpEnabled: true};

/**
 * Who is making this request: {kind: 'api'}, {kind: 'user', user}, {kind: 'legacy'} or null.
 * `users` is the current account list. Fails closed.
 */
export function resolveAuth(req, users) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return isApiRequest(req) ? {kind: 'api'} : null;
  if (openAccess()) return {kind: 'user', user: TEST_USER};
  const session = readSession(req);
  if (!session) return null;
  if (session.u === 'legacy') return users.length === 0 && appPassword() ? {kind: 'legacy'} : null;
  const user = users.find((u) => u.id === session.u);
  if (!user || (user.sessionVersion || 0) !== session.v || !user.totpEnabled) return null;
  return {kind: 'user', user};
}

/* ------------------------------------------------- authenticator app (TOTP) */

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const out = [];
  for (const char of text.replace(/[\s=]/g, '').toUpperCase()) {
    const index = BASE32.indexOf(char);
    if (index < 0) continue;
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

function totpAt(secretBase32, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secretBase32)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const code = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  return String(code).padStart(6, '0');
}

/** Returns the matched time step (to block reuse), or null. Accepts one step of clock drift each way. */
export function checkTotp(secretBase32, code, lastStep = -1) {
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length !== 6) return null;
  const current = Math.floor(Date.now() / 30000);
  for (const step of [current - 1, current, current + 1]) {
    if (step > lastStep && safeEqual(totpAt(secretBase32, step), clean)) return step;
  }
  return null;
}

export const otpauthUrl = (secretBase32, email) =>
  `otpauth://totp/${encodeURIComponent(`QuoteDesk:${email}`)}?secret=${secretBase32}&issuer=QuoteDesk&algorithm=SHA1&digits=6&period=30`;

// Authenticator secrets are encrypted at rest with a key derived from SESSION_SECRET.
const cipherKey = () => createHash('sha256').update(`totp:${secret()}`).digest();

export function encryptSecret(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', cipherKey(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64url')).join('.');
}

export function decryptSecret(sealed) {
  const [iv, tag, data] = String(sealed)
    .split('.')
    .map((p) => Buffer.from(p, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', cipherKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

/* ----------------------------------------------------------- backup codes */

const hashCode = (code) =>
  createHmac('sha256', secret())
    .update(`backup:${code.replace(/\W/g, '').toLowerCase()}`)
    .digest('base64url');

export function newBackupCodes(count = 10) {
  const plain = Array.from({length: count}, () => {
    const raw = randomBytes(5).toString('hex');
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
  return {plain, hashed: plain.map(hashCode)};
}

/** Returns the remaining hashed codes if `code` matched one, else null. */
export function useBackupCode(hashedCodes = [], code) {
  const hashed = hashCode(String(code || ''));
  const index = hashedCodes.findIndex((h) => safeEqual(h, hashed));
  return index < 0 ? null : hashedCodes.filter((_, i) => i !== index);
}

/* ----------------------------------------------------------- Google sign-in */

export const googleConfigured = () => Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

export function googleAuthUrl(redirectUri, state) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** Exchanges the code with Google directly (server to server) and returns {email, name}. */
export async function googleProfile(code, redirectUri) {
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {'Content-Type': 'application/x-www-form-urlencoded'},
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID,
      client_secret: process.env.GOOGLE_CLIENT_SECRET,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
    }),
    signal: AbortSignal.timeout(8000),
  });
  const tokens = await tokenResponse.json();
  if (!tokenResponse.ok || !tokens.access_token) throw new Error(`Google token exchange failed: ${tokens.error || tokenResponse.status}`);
  const infoResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {Authorization: `Bearer ${tokens.access_token}`},
    signal: AbortSignal.timeout(8000),
  });
  const info = await infoResponse.json();
  if (!infoResponse.ok || !info.email || info.email_verified !== true) throw new Error('Google did not return a verified email');
  const picture = typeof info.picture === 'string' && info.picture.startsWith('https://') ? info.picture : '';
  return {email: String(info.email).toLowerCase(), name: info.name || '', picture};
}
