// Copies the JSON document (lib/store.js) into Postgres for one business, keeping every id,
// quote number, link token and card slug, so links customers already have keep working.
// Uploaded files stay in Blob; this only records which business owns them. Refuses to copy
// business records twice into a business that has quotes. Sign-in accounts are copied with
// --users (an upsert: run it just before deploying the code that reads users from Postgres).
//
//   node lib/db/import-json.js                    dry run: prints what would be copied
//   node lib/db/import-json.js --apply            copies business records (needs DATABASE_URL and the Blob token)
//   node lib/db/import-json.js --apply --users    copies sign-in accounts only
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sql} from 'drizzle-orm';
import {DEFAULT_ORG_ID} from '../data/rules.js';
import {SETTING_COLUMNS, rowMaps} from '../data/pg.js';
import {settingsView} from '../views.js';
import {createOrganization, database} from './client.js';
import * as t from './schema.js';

const {plain, quoteMap, documentMap, cardMap} = rowMaps;
// The JSON lists are newest first; insert oldest first so seq keeps the same order.
const oldestFirst = (list = []) => [...list].reverse();

export function plan(doc, fileIds = []) {
  return {
    contacts: doc.contacts?.length ?? 0,
    templates: doc.templates?.length ?? 0,
    quotes: doc.quotes?.length ?? 0,
    decisionRuns: (doc.quotes ?? []).reduce((n, q) => n + (q.runs?.length ?? 0), 0),
    documents: doc.documents?.length ?? 0,
    cards: doc.cards?.length ?? 0,
    files: fileIds.length,
    nextQuoteNumber: settingsView(doc.settings ?? {}).nextQuoteNumber,
    users: doc.users?.length ?? 0,
  };
}

export async function importJson(doc, {orgId = DEFAULT_ORG_ID, fileIds = []} = {}) {
  await createOrganization(orgId);
  const db = await database();
  return db.transaction(async (tx) => {
    const [{count}] = (await tx.execute(sql`select count(*)::int as count from quotes where org_id = ${orgId}`)).rows;
    if (count > 0) throw new Error(`Business ${orgId} already has ${count} quotes in Postgres; not copying again.`);

    const settings = {branding: {}};
    for (const [key, value] of Object.entries(settingsView(doc.settings ?? {}))) {
      if (SETTING_COLUMNS.includes(key)) settings[key] = value;
      else settings.branding[key] = value;
    }
    await tx
      .update(t.orgSettings)
      .set(settings)
      .where(sql`org_id = ${orgId}`);

    for (const c of oldestFirst(doc.contacts)) await tx.insert(t.contacts).values(plain.toRow(c, orgId));
    for (const x of oldestFirst(doc.templates)) await tx.insert(t.templates).values(plain.toRow(x, orgId));
    for (const q of oldestFirst(doc.quotes)) {
      await tx.insert(t.quotes).values(quoteMap.toRow({contactId: '', ...q}, orgId));
      for (const run of q.runs ?? []) {
        const {id, at, ...data} = run;
        await tx.insert(t.decisionRuns).values({id, orgId, quoteId: q.id, at: new Date(at), data});
      }
    }
    for (const d of oldestFirst(doc.documents)) await tx.insert(t.documents).values(documentMap.toRow(d, orgId));
    for (const c of oldestFirst(doc.cards)) await tx.insert(t.cards).values(cardMap.toRow(c, orgId));
    for (const id of fileIds)
      await tx
        .insert(t.files)
        .values({id, orgId, blobPath: `files/${id}`})
        .onConflictDoNothing();
    return plan(doc, fileIds);
  });
}

async function main() {
  const {listFileIds, readDb} = await import('../store.js');
  const doc = await readDb();
  const fileIds = await listFileIds();
  if (!process.argv.includes('--apply')) {
    console.log('Dry run. Would copy:', plan(doc, fileIds));
    return;
  }
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the database to copy into.');
  if (process.argv.includes('--users')) {
    const {importUsers} = await import('../user-store.js');
    await importUsers(doc.users || []);
    console.log('Copied users:', (doc.users || []).length);
  } else console.log('Copied:', await importJson(doc, {fileIds}));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) await main();
