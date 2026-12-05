// With STORE=pg, sign-in accounts live in Postgres (users and memberships), not in the JSON document,
// and accounts copied from the JSON document can still sign in.
import {sql} from 'drizzle-orm';
import {afterAll, beforeAll, expect, it} from 'vitest';
import {database} from '../lib/db/client.js';
import {readDb} from '../lib/store.js';
import {importUsers, mutateUsers, readUsers} from '../lib/user-store.js';
import {client, startServer} from './http.js';

let server;
beforeAll(async () => {
  process.env.APP_PASSWORD = 'legacy-pass';
  server = await startServer();
});
afterAll(() => {
  delete process.env.APP_PASSWORD;
  return server.close();
});

const rows = async (query) => (await (await database()).execute(sql.raw(query))).rows;

it('the first account is saved in Postgres with an admin membership', async () => {
  const browser = client(server.base);
  expect((await browser.post('auth/login', {password: 'legacy-pass'})).status).toBe(200);
  expect((await browser.post('auth/setup', {email: 'dave.fake@example.com', name: 'Dave Fake'})).status).toBe(201);
  expect(await rows('select email, name from users')).toEqual([{email: 'dave.fake@example.com', name: 'Dave Fake'}]);
  expect(await rows('select org_id, role from memberships')).toEqual([{org_id: 'org_1', role: 'admin'}]);
  expect((await readDb()).users).toEqual([]);
});

it('copied accounts keep every sign-in field, and removing one removes its membership', async () => {
  const copied = {
    id: 'u-copied',
    email: 'copied@example.com',
    name: 'Copied',
    role: 'member',
    passwordHash: 'h',
    totpEnabled: true,
    backupCodes: ['a'],
    sessionVersion: 2,
    createdAt: '2026-11-01T10:00:00.000Z',
  };
  const {users: before} = await readUsers();
  await importUsers([...before, copied]);
  expect((await readUsers()).users.find((u) => u.id === 'u-copied')).toEqual(copied);
  await mutateUsers((db) => {
    db.users = db.users.filter((u) => u.id !== 'u-copied');
  });
  expect((await readUsers()).users.map((u) => u.id)).not.toContain('u-copied');
  expect(await rows("select count(*)::int as n from memberships where user_id = 'u-copied'")).toEqual([{n: 0}]);
});
