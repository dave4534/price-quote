// People: /api/v1/users (admins manage accounts) and /api/v1/me (your own profile).
import {randomUUID} from 'node:crypto';
import {cleanEmail, inviteFields, inviteUrl, now, updateUser, userView, validEmail} from '../accounts.js';
import {fail, readJson, send} from '../http.js';
import {mutateUsers, readUsers} from '../user-store.js';

/* ------------------------------------------------- /api/v1/users (admins) */

export async function usersRoutes(req, res, [id, action], auth) {
  if (auth.kind !== 'user' || auth.user.role !== 'admin') throw fail(403, 'Only an admin can manage users');
  const me = auth.user;

  if (!id) {
    if (req.method === 'GET') return send(res, 200, {data: (await readUsers()).users.map(userView)});
    if (req.method === 'POST') {
      const input = await readJson(req);
      const email = cleanEmail(input.email);
      if (!validEmail(email)) throw fail(422, 'Enter a valid email');
      const role = input.role === 'admin' ? 'admin' : 'member';
      const user = await mutateUsers((db) => {
        if ((db.users ||= []).some((u) => u.email === email)) throw fail(409, 'This email already has an account');
        const created = {
          id: randomUUID(),
          email,
          name: String(input.name || '').slice(0, 100),
          role,
          sessionVersion: 0,
          createdAt: now(),
          ...inviteFields(),
        };
        db.users.push(created);
        return created;
      });
      return send(res, 201, {data: {...userView(user), inviteUrl: inviteUrl(req, user)}});
    }
    throw fail(405, 'Method not allowed');
  }

  const adminsLeft = (db, except) => db.users.filter((u) => u.role === 'admin' && u.id !== except).length;

  // Reset: signs the person out everywhere, clears password and authenticator, issues a fresh invite link.
  if (action === 'reset' && req.method === 'POST') {
    const user = await updateUser(id, (u) => {
      delete u.passwordHash;
      delete u.totpSecret;
      delete u.pendingTotpSecret;
      delete u.lastTotpStep;
      u.totpEnabled = false;
      u.backupCodes = [];
      u.failures = 0;
      delete u.lockUntil;
      u.sessionVersion = (u.sessionVersion || 0) + 1;
      Object.assign(u, inviteFields());
      return u;
    });
    return send(res, 200, {data: {...userView(user), inviteUrl: inviteUrl(req, user)}});
  }

  if (!action && req.method === 'PATCH') {
    const input = await readJson(req);
    const user = await updateUser(id, (u, db) => {
      if (input.name !== undefined) u.name = String(input.name).slice(0, 100);
      if (input.role === 'admin' || input.role === 'member') {
        if (u.role === 'admin' && input.role === 'member' && !adminsLeft(db, u.id)) throw fail(409, 'Keep at least one admin');
        u.role = input.role;
      }
      return u;
    });
    return send(res, 200, {data: userView(user)});
  }

  if (!action && req.method === 'DELETE') {
    if (id === me.id) throw fail(409, 'You cannot remove yourself');
    await mutateUsers((db) => {
      const user = (db.users ||= []).find((u) => u.id === id);
      if (!user) throw fail(404, 'Not found');
      if (user.role === 'admin' && !adminsLeft(db, id)) throw fail(409, 'Keep at least one admin');
      db.users = db.users.filter((u) => u.id !== id);
    });
    return send(res, 200, {ok: true});
  }

  throw fail(405, 'Method not allowed');
}

/* ------------------------------------------- /api/v1/me (the signed-in person) */

export async function meRoutes(req, res, args, auth) {
  if (auth.kind !== 'user') throw fail(403, 'Only a signed-in person has a profile');
  if (args.length || req.method !== 'PATCH') throw fail(405, 'Method not allowed');
  const input = await readJson(req);
  const user = await updateUser(auth.user.id, (u) => {
    if (input.name !== undefined) u.name = String(input.name).slice(0, 100);
    if (input.avatarId === null || input.avatarId === '') delete u.avatarId;
    else if (input.avatarId !== undefined) {
      if (!/^[\w-]{8,64}$/.test(String(input.avatarId))) throw fail(422, 'avatarId is not a file id');
      u.avatarId = String(input.avatarId);
    }
    return u;
  });
  return send(res, 200, {data: userView(user)});
}
