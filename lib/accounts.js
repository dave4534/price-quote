// The account model: how a user record is shown, invited, changed and locked out.
// Users live in lib/user-store.js; the routes are lib/routes/auth.js and lib/routes/users.js.
import {randomToken} from './auth.js';
import {fail, publicBase} from './http.js';
import {mutateUsers} from './user-store.js';

export const now = () => new Date().toISOString();
const INVITE_DAYS = 7;
const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
export const slow = () => new Promise((resolve) => setTimeout(resolve, 700));
export const cleanEmail = (value) =>
  String(value || '')
    .trim()
    .toLowerCase()
    .slice(0, 200);
export const validEmail = (email) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

export const userView = (u) => ({
  id: u.id,
  email: u.email,
  name: u.name || '',
  role: u.role,
  // An uploaded photo wins over the Google profile picture.
  avatarUrl: u.avatarId ? `/api/v1/files/${u.avatarId}` : u.googlePicture || '',
  hasUploadedAvatar: Boolean(u.avatarId),
  status: u.totpEnabled ? 'active' : 'invited',
  hasPassword: Boolean(u.passwordHash),
  backupCodesLeft: (u.backupCodes || []).length,
  lastSignInAt: u.lastSignInAt || null,
  createdAt: u.createdAt,
});

export const inviteFields = () => ({inviteToken: randomToken(24), inviteExpires: Date.now() + INVITE_DAYS * 86400000});
export const inviteUrl = (req, user) => `${publicBase(req)}/invite/${user.inviteToken}`;

/** Wraps a change to one user, re-read inside the write so concurrent edits are safe. */
export const updateUser = (id, change) =>
  mutateUsers((db) => {
    const user = db.users.find((u) => u.id === id);
    if (!user) throw fail(404, 'Not found');
    return change(user, db);
  });

export function assertNotLocked(user) {
  if (user.lockUntil && user.lockUntil > Date.now()) {
    throw fail(429, `Too many wrong attempts. Try again in ${Math.ceil((user.lockUntil - Date.now()) / 60000)} minutes.`);
  }
}

export const recordFailure = (id) =>
  updateUser(id, (user) => {
    user.failures = (user.failures || 0) + 1;
    if (user.failures >= MAX_FAILURES) {
      user.lockUntil = Date.now() + LOCK_MINUTES * 60000;
      user.failures = 0;
    }
  });
