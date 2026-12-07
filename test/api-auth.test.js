// Sign-in flow: shared password -> first admin -> invite -> password -> authenticator 2FA.
// Google sign-in needs Google itself, so only its "not set up" answer is covered here.
import {createHmac} from 'node:crypto';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {checkTotp} from '../lib/auth.js';
import {client, startServer} from './http.js';

const SHARED_PASSWORD = 'shared-test-password';
const EMAIL = 'owner@example.com';
const PASSWORD = 'correct horse battery';

// Independent RFC 6238 code generator, so the app's own TOTP code is checked against something else.
function base32ToBuffer(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of text.replace(/\s/g, '')) bits += alphabet.indexOf(char).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
}
function totpCode(secret, time = Date.now(), digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(time / 30000)));
  const hmac = createHmac('sha1', base32ToBuffer(secret)).update(counter).digest();
  const offset = hmac[19] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

let server;
let browser;
let secret;
let backupCodes;

beforeAll(async () => {
  process.env.APP_PASSWORD = SHARED_PASSWORD;
  server = await startServer();
  browser = client(server.base);
});
afterAll(async () => {
  delete process.env.APP_PASSWORD;
  await server.close();
});

describe('checkTotp', () => {
  it('matches the RFC 6238 test vector', () => {
    vi.useFakeTimers();
    vi.setSystemTime(59 * 1000);
    // RFC 6238 SHA1 vector at T=59 is 94287082; the last 6 digits are the 6-digit code.
    expect(checkTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082')).toBe(1);
    expect(checkTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '000000')).toBeNull();
    // A step already used cannot be used again.
    expect(checkTotp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', '287082', 1)).toBeNull();
    vi.useRealTimers();
  });
});

describe('sign-in flow', () => {
  it('starts signed out, offering the shared password', async () => {
    const {data} = await browser.get('auth/me');
    expect(data).toMatchObject({state: 'signed-out', legacyLogin: true, google: false});
  });

  it('rejects a wrong shared password', async () => {
    expect((await browser.post('auth/login', {password: 'wrong'})).status).toBe(401);
  });

  it('the shared password signs in and asks to create the first account', async () => {
    expect((await browser.post('auth/login', {password: SHARED_PASSWORD})).status).toBe(200);
    expect((await browser.get('auth/me')).data).toMatchObject({state: 'signed-in', legacy: true, needsSetup: true});
    expect((await browser.get('v1/quotes')).status).toBe(200);
  });

  let invitePath;
  it('creates the first admin and signs the shared password out', async () => {
    const {status, data} = await browser.post('auth/setup', {email: EMAIL, name: 'Owner'});
    expect(status).toBe(201);
    invitePath = new URL(data.inviteUrl).pathname.replace('/invite/', 'auth/invite/');
    expect((await browser.get('auth/me')).data.state).toBe('signed-out');
  });

  it('no longer accepts the shared password once an account exists', async () => {
    const {status} = await browser.post('auth/login', {password: SHARED_PASSWORD});
    expect(status).toBe(401);
    expect((await browser.get('auth/me')).data.legacyLogin).toBe(false);
  });

  it('the invite link sets a password, then requires authenticator setup', async () => {
    expect((await browser.get(invitePath)).data).toMatchObject({email: EMAIL});
    expect((await browser.post(invitePath, {password: 'short'})).status).toBe(422);
    const {status, data} = await browser.post(invitePath, {password: PASSWORD});
    expect(status).toBe(200);
    expect(data.state).toBe('enroll');
    // Not signed in yet: the second factor is still owed.
    expect((await browser.get('v1/quotes')).status).toBe(401);
    // The invite link works only once.
    expect((await browser.get(invitePath)).status).toBe(404);
  });

  it('enrolls the authenticator with a valid code and returns backup codes', async () => {
    const start = await browser.post('auth/enroll/start');
    expect(start.status).toBe(200);
    expect(start.data.qr).toMatch(/^data:image\/svg\+xml;base64,/);
    secret = start.data.secret.replace(/\s/g, '');

    expect((await browser.post('auth/enroll/finish', {code: '000000'})).status).toBe(401);
    const finish = await browser.post('auth/enroll/finish', {code: totpCode(secret)});
    expect(finish.status).toBe(200);
    expect(finish.data.state).toBe('signed-in');
    expect(finish.data.backupCodes).toHaveLength(10);
    backupCodes = finish.data.backupCodes;

    expect((await browser.get('auth/me')).data).toMatchObject({state: 'signed-in', user: {email: EMAIL, role: 'admin', status: 'active'}});
    expect((await browser.get('v1/quotes')).status).toBe(200);
  });

  it('signs out', async () => {
    await browser.post('auth/logout');
    expect((await browser.get('auth/me')).data.state).toBe('signed-out');
    expect((await browser.get('v1/quotes')).status).toBe(401);
  });

  it('rejects a wrong email or password', async () => {
    expect((await browser.post('auth/login', {email: EMAIL, password: 'wrong password'})).status).toBe(401);
    expect((await browser.post('auth/login', {email: 'nobody@example.com', password: PASSWORD})).status).toBe(401);
  });

  it('a right password still needs the authenticator code', async () => {
    const {status, data} = await browser.post('auth/login', {email: ' Owner@Example.com ', password: PASSWORD});
    expect(status).toBe(200);
    expect(data.state).toBe('totp');
    expect((await browser.get('v1/quotes')).status).toBe(401);
    expect((await browser.post('auth/totp', {code: '000000'})).status).toBe(401);
  });

  it('a backup code works once as the second factor', async () => {
    const {status, data} = await browser.post('auth/totp', {code: backupCodes[0]});
    expect(status).toBe(200);
    expect(data).toMatchObject({state: 'signed-in', backupCodesLeft: 9});
    expect((await browser.get('v1/quotes')).status).toBe(200);

    await browser.post('auth/logout');
    await browser.post('auth/login', {email: EMAIL, password: PASSWORD});
    expect((await browser.post('auth/totp', {code: backupCodes[0]})).status).toBe(401);
  });

  it('the second factor step cannot be skipped by calling it without a password first', async () => {
    const stranger = client(server.base);
    expect((await stranger.post('auth/totp', {code: totpCode(secret)})).status).toBe(401);
  });

  it('a forged session cookie is refused', async () => {
    const forged = client(server.base);
    const body = Buffer.from(JSON.stringify({u: 'legacy', v: 0, e: Date.now() + 1e9})).toString('base64url');
    forged.jar.set('qd_session', `${body}.not-a-real-signature`);
    expect((await forged.get('v1/quotes')).status).toBe(401);
  });

  it('Google sign-in answers 404 when it is not set up', async () => {
    expect((await browser.get('auth/google')).status).toBe(404);
  });
});

describe('open access for test copies', () => {
  const saved = {...process.env};
  afterEach(() => {
    process.env.OPEN_ACCESS = saved.OPEN_ACCESS;
    process.env.VERCEL = saved.VERCEL;
    process.env.VERCEL_ENV = saved.VERCEL_ENV;
    for (const k of ['OPEN_ACCESS', 'VERCEL', 'VERCEL_ENV']) if (saved[k] === undefined) delete process.env[k];
  });

  it('signs everyone in on a preview with OPEN_ACCESS=1, never in production', async () => {
    const {resolveAuth} = await import('../lib/auth.js');
    const req = {headers: {}};
    process.env.OPEN_ACCESS = '1';
    process.env.VERCEL = '1';
    process.env.VERCEL_ENV = 'preview';
    expect(resolveAuth(req, [])?.user.role).toBe('admin');
    process.env.VERCEL_ENV = 'production';
    expect(resolveAuth(req, [])).toBeNull();
    delete process.env.OPEN_ACCESS;
    process.env.VERCEL_ENV = 'preview';
    expect(resolveAuth(req, [])).toBeNull();
  });
});
