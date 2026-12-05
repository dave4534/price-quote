// Sign-in steps: /api/auth/* (password, Google, invite, authenticator, backup codes).
import {randomUUID} from 'node:crypto';
import QRCode from 'qrcode';
import {
  assertNotLocked,
  cleanEmail,
  inviteFields,
  inviteUrl,
  now,
  recordFailure,
  slow,
  updateUser,
  userView,
  validEmail,
} from '../accounts.js';
import {
  COOKIES,
  checkPassword,
  checkTotp,
  clearCookie,
  decryptSecret,
  encryptSecret,
  googleAuthUrl,
  googleConfigured,
  googleProfile,
  hashPassword,
  newBackupCodes,
  newTotpSecret,
  oauthCookie,
  otpauthUrl,
  pendingCookie,
  randomToken,
  readOauth,
  readPending,
  readTrust,
  resolveAuth,
  sessionCookie,
  trustCookie,
  useBackupCode,
  verifyHash,
} from '../auth.js';
import {fail, publicBase, readJson, send} from '../http.js';
import {mutate, readDb} from '../store.js';

/** First factor passed: go to the second factor, or straight in on a remembered device. */
function afterFirstFactor(req, user) {
  if (user.totpEnabled && readTrust(req, user)) {
    return {state: 'signed-in', cookies: [sessionCookie(req, user), clearCookie(req, COOKIES.PENDING)]};
  }
  const stage = user.totpEnabled ? 'totp' : 'enroll';
  return {state: stage, cookies: [pendingCookie(req, user, stage)]};
}

async function pendingUser(req, stage) {
  const pending = readPending(req);
  if (!pending || pending.s !== stage) throw fail(401, 'The sign-in step expired. Start again.');
  const user = ((await readDb()).users || []).find((u) => u.id === pending.u);
  if (!user || (user.sessionVersion || 0) !== pending.v) throw fail(401, 'The sign-in step expired. Start again.');
  assertNotLocked(user);
  return user;
}

const signIn = (req, user, remember) => [
  sessionCookie(req, user),
  clearCookie(req, COOKIES.PENDING),
  ...(remember ? [trustCookie(req, user)] : []),
];

async function qrFor(secretBase32, email) {
  const svg = await QRCode.toString(otpauthUrl(secretBase32, email), {type: 'svg', margin: 1, width: 220});
  return `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
}

/* ------------------------------------------------------------ /api/auth/* */

export async function authRoutes(req, res, [step, ...args]) {
  const db = await readDb();
  const users = db.users || [];

  if (step === 'me' && req.method === 'GET') {
    const google = googleConfigured();
    const auth = resolveAuth(req, users);
    if (auth?.kind === 'user') return send(res, 200, {state: 'signed-in', user: userView(auth.user), google});
    if (auth?.kind === 'legacy') return send(res, 200, {state: 'signed-in', legacy: true, needsSetup: true, google});
    const pending = readPending(req);
    const pendingUserRecord = pending && users.find((u) => u.id === pending.u && (u.sessionVersion || 0) === pending.v);
    if (pendingUserRecord) return send(res, 200, {state: pending.s, email: pendingUserRecord.email, google});
    return send(res, 200, {state: 'signed-out', google, legacyLogin: users.length === 0});
  }

  if (step === 'google' && req.method === 'GET') {
    if (!googleConfigured()) throw fail(404, 'Google sign-in is not set up');
    const redirectUri = `${publicBase(req)}/api/auth/google/callback`;
    if (args[0] !== 'callback') {
      const state = randomToken(18);
      res.statusCode = 302;
      res.setHeader('Set-Cookie', oauthCookie(req, {s: state, i: req.query.invite || ''}));
      res.setHeader('Location', googleAuthUrl(redirectUri, state));
      return res.end();
    }
    const fallback = (message) => {
      res.statusCode = 302;
      res.setHeader('Set-Cookie', clearCookie(req, COOKIES.OAUTH));
      res.setHeader('Location', `/?signin_error=${encodeURIComponent(message)}`);
      return res.end();
    };
    const saved = readOauth(req);
    if (!saved || !req.query.state || saved.s !== req.query.state || !req.query.code)
      return fallback('הכניסה עם Google לא הושלמה. נסו שוב.');
    let profile;
    try {
      profile = await googleProfile(req.query.code, redirectUri);
    } catch (error) {
      console.warn(error.message);
      return fallback('הכניסה עם Google נכשלה. נסו שוב.');
    }
    const match = users.find((u) => u.email === profile.email);
    if (!match) return fallback(`החשבון ${profile.email} לא הוזמן ל־QuoteDesk. בקשו הזמנה ממנהל המערכת.`);
    if (match.lockUntil && match.lockUntil > Date.now()) return fallback('יותר מדי ניסיונות שגויים. נסו שוב בעוד כמה דקות.');
    // Signing in with Google accepts a waiting invite for the same email.
    const user = await updateUser(match.id, (u) => {
      if (u.inviteToken) {
        delete u.inviteToken;
        delete u.inviteExpires;
      }
      if (!u.name && profile.name) u.name = profile.name;
      if (profile.picture) u.googlePicture = profile.picture;
      return u;
    });
    const next = afterFirstFactor(req, user);
    if (next.state === 'signed-in')
      await updateUser(user.id, (u) => {
        u.lastSignInAt = now();
      });
    res.statusCode = 302;
    res.setHeader('Set-Cookie', [...next.cookies, clearCookie(req, COOKIES.OAUTH)]);
    res.setHeader('Location', '/');
    return res.end();
  }

  if (step === 'invite' && args[0]) {
    const user = users.find((u) => u.inviteToken && u.inviteToken === args[0] && u.inviteExpires > Date.now());
    if (!user) throw fail(404, 'This invite link expired or was already used. Ask for a new one.');
    if (req.method === 'GET') return send(res, 200, {email: user.email, name: user.name || '', google: googleConfigured()});
    if (req.method === 'POST') {
      const {password, name} = await readJson(req);
      if (typeof password !== 'string' || password.length < 8) throw fail(422, 'Choose a password of at least 8 characters');
      if (password.length > 200) throw fail(422, 'The password is too long');
      const saved = await updateUser(user.id, (u) => {
        if (u.inviteToken !== args[0]) throw fail(404, 'This invite link was already used');
        u.passwordHash = hashPassword(password);
        if (name) u.name = String(name).slice(0, 100);
        delete u.inviteToken;
        delete u.inviteExpires;
        return u;
      });
      return send(res, 200, {state: 'enroll'}, {'Set-Cookie': [pendingCookie(req, saved, 'enroll')]});
    }
  }

  if (req.method !== 'POST') throw fail(405, 'Method not allowed');

  if (step === 'logout') {
    return send(res, 200, {ok: true}, {'Set-Cookie': [clearCookie(req, COOKIES.SESSION), clearCookie(req, COOKIES.PENDING)]});
  }

  if (step === 'login') {
    const {email, password} = await readJson(req);
    // The shared password works only until the first account exists.
    if (!email) {
      if (users.length === 0 && checkPassword(password || ''))
        return send(res, 200, {state: 'signed-in'}, {'Set-Cookie': sessionCookie(req, null)});
      await slow();
      throw fail(401, users.length ? 'Sign in with your email' : 'Wrong password');
    }
    const user = users.find((u) => u.email === cleanEmail(email));
    if (user) assertNotLocked(user);
    if (!user || !user.passwordHash || !verifyHash(password || '', user.passwordHash)) {
      if (user?.passwordHash) await recordFailure(user.id);
      await slow();
      throw fail(401, 'Wrong email or password');
    }
    const next = afterFirstFactor(req, user);
    await updateUser(user.id, (u) => {
      u.failures = 0;
      if (next.state === 'signed-in') u.lastSignInAt = now();
    });
    return send(res, 200, {state: next.state}, {'Set-Cookie': next.cookies});
  }

  if (step === 'totp') {
    const user = await pendingUser(req, 'totp');
    const {code, remember} = await readJson(req);
    let matched = false;
    const saved = await updateUser(user.id, (u) => {
      const stepMatched = checkTotp(decryptSecret(u.totpSecret), code, u.lastTotpStep ?? -1);
      if (stepMatched != null) {
        u.lastTotpStep = stepMatched;
        matched = true;
      } else {
        const remaining = useBackupCode(u.backupCodes, code);
        if (remaining) {
          u.backupCodes = remaining;
          matched = true;
        }
      }
      if (matched) {
        u.failures = 0;
        u.lastSignInAt = now();
      }
      return u;
    });
    if (!matched) {
      await recordFailure(user.id);
      await slow();
      throw fail(401, 'Wrong code');
    }
    return send(res, 200, {state: 'signed-in', backupCodesLeft: saved.backupCodes.length}, {'Set-Cookie': signIn(req, saved, remember)});
  }

  if (step === 'enroll' && args[0] === 'start') {
    const user = await pendingUser(req, 'enroll');
    const plain = newTotpSecret();
    await updateUser(user.id, (u) => {
      u.pendingTotpSecret = encryptSecret(plain);
    });
    return send(res, 200, {qr: await qrFor(plain, user.email), secret: plain.match(/.{1,4}/g).join(' '), email: user.email});
  }

  if (step === 'enroll' && args[0] === 'finish') {
    const user = await pendingUser(req, 'enroll');
    const {code, remember} = await readJson(req);
    if (!user.pendingTotpSecret) throw fail(409, 'Start the authenticator setup again');
    const stepMatched = checkTotp(decryptSecret(user.pendingTotpSecret), code);
    if (stepMatched == null) {
      await recordFailure(user.id);
      await slow();
      throw fail(401, 'Wrong code. Check the app shows QuoteDesk and try the newest code.');
    }
    const codes = newBackupCodes();
    const saved = await updateUser(user.id, (u) => {
      u.totpSecret = u.pendingTotpSecret;
      delete u.pendingTotpSecret;
      u.totpEnabled = true;
      u.lastTotpStep = stepMatched;
      u.backupCodes = codes.hashed;
      u.failures = 0;
      u.lastSignInAt = now();
      return u;
    });
    return send(res, 200, {state: 'signed-in', backupCodes: codes.plain}, {'Set-Cookie': signIn(req, saved, remember)});
  }

  // While only the shared password exists, whoever holds it creates the first admin account.
  if (step === 'setup') {
    if (resolveAuth(req, users)?.kind !== 'legacy') throw fail(403, 'Accounts already exist');
    const input = await readJson(req);
    const email = cleanEmail(input.email);
    if (!validEmail(email)) throw fail(422, 'Enter a valid email');
    const user = await mutate((fresh) => {
      if ((fresh.users ||= []).length) throw fail(409, 'Accounts already exist');
      const created = {
        id: randomUUID(),
        email,
        name: String(input.name || '').slice(0, 100),
        role: 'admin',
        sessionVersion: 0,
        createdAt: now(),
        ...inviteFields(),
      };
      fresh.users.push(created);
      return created;
    });
    return send(res, 201, {inviteUrl: inviteUrl(req, user)}, {'Set-Cookie': clearCookie(req, COOKIES.SESSION)});
  }

  if (step === 'backup-codes') {
    const auth = resolveAuth(req, users);
    if (auth?.kind !== 'user') throw fail(401, 'Sign in first');
    const {code} = await readJson(req);
    const codes = newBackupCodes();
    let matched = false;
    await updateUser(auth.user.id, (u) => {
      const stepMatched = checkTotp(decryptSecret(u.totpSecret), code, u.lastTotpStep ?? -1);
      if (stepMatched == null) return;
      matched = true;
      u.lastTotpStep = stepMatched;
      u.backupCodes = codes.hashed;
    });
    if (!matched) throw fail(401, 'Wrong code');
    return send(res, 200, {backupCodes: codes.plain});
  }

  throw fail(404, 'Not found');
}
