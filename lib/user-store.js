// Where sign-in accounts live. With STORE=pg: the users table (plus a membership in the one
// business); otherwise the users list in the JSON document (lib/store.js).
// Both give the same shape: readUsers() -> {users}, and mutateUsers(change) runs
// change({users}) on a fresh copy and saves whatever the list holds afterwards, one writer at a time.
import {DEFAULT_ORG_ID} from './data/rules.js';
import {mutate, readDb} from './store.js';

const usePg = () => process.env.STORE === 'pg';

// Column fields; everything else on a user (password hash, authenticator, invite...) goes in data.
function toRow(user) {
  const {id, email, name, createdAt, ...data} = user;
  return {id, email, name: name || '', data, ...(createdAt ? {createdAt: new Date(createdAt)} : {})};
}

function fromRow(row) {
  return {...row.data, id: row.id, email: row.email, name: row.name, createdAt: row.createdAt.toISOString()};
}

async function pg() {
  const [{database}, t, {asc, inArray, notInArray, sql}] = await Promise.all([
    import('./db/client.js'),
    import('./db/schema.js'),
    import('drizzle-orm'),
  ]);
  return {database, t, asc, inArray, notInArray, sql};
}

export async function readUsers() {
  if (!usePg()) return {users: (await readDb()).users || []};
  const {database, t, asc} = await pg();
  const db = await database();
  return {users: (await db.select().from(t.users).orderBy(asc(t.users.createdAt))).map(fromRow)};
}

/** Saves every user in the list (inserting new ones) and removes users no longer in it. */
export async function saveUsers(tx, users, {t, notInArray, sql}) {
  for (const user of users) {
    const row = toRow(user);
    await tx
      .insert(t.users)
      .values(row)
      .onConflictDoUpdate({target: t.users.id, set: {email: row.email, name: row.name, data: row.data}});
    const role = user.role === 'admin' ? 'admin' : 'member';
    await tx
      .insert(t.memberships)
      .values({orgId: DEFAULT_ORG_ID, userId: user.id, role})
      .onConflictDoUpdate({target: [t.memberships.orgId, t.memberships.userId], set: {role}});
  }
  const ids = users.map((u) => u.id);
  await tx.delete(t.users).where(ids.length ? notInArray(t.users.id, ids) : sql`true`);
}

export async function mutateUsers(change) {
  if (!usePg()) return mutate((db) => change(Object.assign(db, {users: db.users || []})));
  const helpers = await pg();
  const {database, t, asc, sql} = helpers;
  const db = await database();
  return db.transaction(async (tx) => {
    // One account writer at a time, so two changes never overwrite each other.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('quotedesk_users'))`);
    const state = {users: (await tx.select().from(t.users).orderBy(asc(t.users.createdAt))).map(fromRow)};
    const result = await change(state);
    await saveUsers(tx, state.users, helpers);
    return result;
  });
}

/** Copies the JSON document's users into Postgres (lib/db/import-json.js). */
export async function importUsers(users) {
  const helpers = await pg();
  const db = await helpers.database();
  const {createOrganization} = await import('./db/client.js');
  await createOrganization(DEFAULT_ORG_ID);
  return db.transaction((tx) => saveUsers(tx, users, helpers));
}
