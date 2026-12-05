// The data module over Postgres (selected with STORE=pg). Same operations and results as
// lib/data/json.js. Each operation runs in one transaction under withOrg, so row-level
// security limits it to ctx.orgId; queries also filter on org_id themselves.
import {randomUUID} from 'node:crypto';
import {and, asc, desc, eq, ne, sql} from 'drizzle-orm';
import {hashPassword, randomToken} from '../auth.js';
import {createOrganization, database, withOrg} from '../db/client.js';
import * as t from '../db/schema.js';
import {now, record} from '../records.js';
import {fail, pick, shapes} from '../schema.js';
import {getFile, putFile, removeFile} from '../store.js';
import * as rules from './rules.js';

export {createOrganization};

const TIMES = new Set(['createdAt', 'updatedAt']);
const uniqueViolation = (error) => (error?.code ?? error?.cause?.code) === '23505';

/**
 * Maps one record kind between the shape the app uses and its table row: the listed
 * fields are columns, everything else goes in the data jsonb column.
 */
function mapper(columns, {emptyAsNull = []} = {}) {
  return {
    toRow(entry, orgId) {
      const {id, runCount, openFlags, runs, ...rest} = entry;
      const row = {id, orgId, data: {}};
      for (const [key, value] of Object.entries(rest)) {
        if (!columns.includes(key)) row.data[key] = value;
        else if (TIMES.has(key)) row[key] = new Date(value);
        else row[key] = emptyAsNull.includes(key) && value === '' ? null : value;
      }
      return row;
    },
    fromRow(row) {
      const entry = {...row.data, id: row.id};
      for (const key of columns) {
        if (TIMES.has(key)) entry[key] = row[key].toISOString();
        else entry[key] = emptyAsNull.includes(key) ? (row[key] ?? '') : row[key];
      }
      return entry;
    },
  };
}

const plain = mapper(['createdAt', 'updatedAt']);
const quoteMap = mapper(['number', 'token', 'externalId', 'status', 'contactId', 'createdAt', 'updatedAt'], {emptyAsNull: ['externalId']});
const documentMap = mapper(['token', 'isTemplate', 'createdAt', 'updatedAt']);
const cardMap = mapper(['slug', 'createdAt', 'updatedAt']);

/** How each record kind maps to its table row (used by lib/db/import-json.js). */
export const rowMaps = {plain, quoteMap, documentMap, cardMap};

async function one(query) {
  const [row] = await query;
  if (!row) throw fail(404, 'Not found');
  return row;
}

// ---- generic collections -------------------------------------------------------------

function collection(table, map, hooks = {}) {
  const read = (tx, ctx, id, lock = false) => {
    const query = tx
      .select()
      .from(table)
      .where(and(eq(table.orgId, ctx.orgId), eq(table.id, id)));
    return one(lock ? query.for('update') : query);
  };
  const write = async (work) => {
    try {
      return await work();
    } catch (error) {
      if (uniqueViolation(error) && hooks.onUnique) throw hooks.onUnique(error);
      throw error;
    }
  };
  return {
    read,
    list: (ctx) =>
      withOrg(ctx.orgId, async (tx) =>
        (await tx.select().from(table).where(eq(table.orgId, ctx.orgId)).orderBy(desc(table.seq))).map(map.fromRow),
      ),
    get: (ctx, id) => withOrg(ctx.orgId, async (tx) => map.fromRow(await read(tx, ctx, id))),
    create: (ctx, fields, input = {}) =>
      write(() =>
        withOrg(ctx.orgId, async (tx) => {
          const entry = record(fields);
          await hooks.prepare?.(tx, ctx, entry, input);
          await tx.insert(table).values(map.toRow(entry, ctx.orgId));
          return entry;
        }),
      ),
    update: (ctx, id, changes, input = {}) =>
      write(() =>
        withOrg(ctx.orgId, async (tx) => {
          const entry = map.fromRow(await read(tx, ctx, id, true));
          hooks.beforeUpdate?.(entry);
          Object.assign(entry, changes, {updatedAt: now()});
          await hooks.prepare?.(tx, ctx, entry, input);
          const {id: _, orgId, ...row} = map.toRow(entry, ctx.orgId);
          await tx
            .update(table)
            .set(row)
            .where(and(eq(table.orgId, ctx.orgId), eq(table.id, id)));
          return entry;
        }),
      ),
    remove: (ctx, id) =>
      withOrg(ctx.orgId, async (tx) => {
        await one(
          tx
            .delete(table)
            .where(and(eq(table.orgId, ctx.orgId), eq(table.id, id)))
            .returning({id: table.id}),
        );
      }),
  };
}

// ---- contacts ------------------------------------------------------------------------

const contactTable = collection(t.contacts, plain);

async function upsertContact(tx, ctx, input) {
  const {data, digits, email, updates} = rules.contactMatcher(input);
  const conditions = [];
  if (digits) conditions.push(sql`regexp_replace(coalesce(${t.contacts.data}->>'phone', ''), '\\D', '', 'g') = ${digits}`);
  if (email) conditions.push(sql`lower(coalesce(${t.contacts.data}->>'email', '')) = ${email}`);
  if (conditions.length) {
    const [row] = await tx
      .select()
      .from(t.contacts)
      .where(and(eq(t.contacts.orgId, ctx.orgId), sql`(${sql.join(conditions, sql` or `)})`))
      .orderBy(desc(t.contacts.seq))
      .limit(1)
      .for('update');
    if (row) {
      const contact = Object.assign(plain.fromRow(row), updates, {updatedAt: now()});
      const {id: _, orgId, ...changes} = plain.toRow(contact, ctx.orgId);
      await tx.update(t.contacts).set(changes).where(eq(t.contacts.id, contact.id));
      return {contact, created: false};
    }
  }
  const contact = record(data);
  await tx.insert(t.contacts).values(plain.toRow(contact, ctx.orgId));
  return {contact, created: true};
}

const findContact = async (tx, ctx, id) => {
  if (!id) return null;
  const [row] = await tx
    .select()
    .from(t.contacts)
    .where(and(eq(t.contacts.orgId, ctx.orgId), eq(t.contacts.id, id)));
  return row ? plain.fromRow(row) : null;
};

export const contacts = {
  ...contactTable,
  upsert: (ctx, input) => withOrg(ctx.orgId, (tx) => upsertContact(tx, ctx, input)),
};

// ---- settings ------------------------------------------------------------------------

export const SETTING_COLUMNS = ['nextQuoteNumber', 'vatRate', 'webhookUrl', 'webhookSecret'];

async function readSettings(tx, ctx, lock = false) {
  await tx.insert(t.orgSettings).values({orgId: ctx.orgId}).onConflictDoNothing();
  const query = tx.select().from(t.orgSettings).where(eq(t.orgSettings.orgId, ctx.orgId));
  const [row] = await (lock ? query.for('update') : query);
  const settings = {...row.branding, nextQuoteNumber: row.nextQuoteNumber};
  for (const key of ['vatRate', 'webhookUrl', 'webhookSecret']) if (row[key] != null) settings[key] = row[key];
  return settings;
}

export const settings = {
  get: (ctx) => withOrg(ctx.orgId, (tx) => readSettings(tx, ctx)),
  update: (ctx, changes) =>
    withOrg(ctx.orgId, async (tx) => {
      const merged = rules.mergeSettings(await readSettings(tx, ctx, true), changes, randomToken);
      const row = {branding: {}};
      for (const [key, value] of Object.entries(merged)) {
        if (SETTING_COLUMNS.includes(key)) row[key] = value;
        else row.branding[key] = value;
      }
      await tx.update(t.orgSettings).set(row).where(eq(t.orgSettings.orgId, ctx.orgId));
      return merged;
    }),
};

// ---- templates, cards, documents -----------------------------------------------------

export const templates = collection(t.templates, plain);

export const cards = collection(t.cards, cardMap, {
  prepare: async (tx, ctx, card) => {
    rules.prepareCard(card, randomToken);
    if (card.isPrimary) {
      await tx
        .update(t.cards)
        .set({data: sql`jsonb_set(${t.cards.data}, '{isPrimary}', 'false')`})
        .where(and(eq(t.cards.orgId, ctx.orgId), ne(t.cards.id, card.id)));
    }
  },
  onUnique: () => rules.slugTaken(),
});

const prepareDocument = async (tx, ctx, doc, input = {}) =>
  rules.prepareDocument(doc, input, await findContact(tx, ctx, doc.contactId), randomToken, hashPassword);

const documentTable = collection(t.documents, documentMap, {
  prepare: prepareDocument,
  beforeUpdate: (doc) => {
    if (doc.signature) throw fail(409, 'A signed document cannot be edited');
  },
});

async function saveDocument(tx, ctx, doc) {
  const {id, orgId, ...row} = documentMap.toRow(doc, ctx.orgId);
  await tx
    .update(t.documents)
    .set(row)
    .where(and(eq(t.documents.orgId, ctx.orgId), eq(t.documents.id, id)));
  return doc;
}

export const documents = {
  ...documentTable,
  markSent: (ctx, id) =>
    withOrg(ctx.orgId, async (tx) => {
      const doc = documentMap.fromRow(await documentTable.read(tx, ctx, id, true));
      return saveDocument(tx, ctx, Object.assign(doc, rules.documentSentChanges(doc)));
    }),
  duplicate: (ctx, id, {asTemplate = false} = {}) =>
    withOrg(ctx.orgId, async (tx) => {
      const entry = record(rules.documentCopy(documentMap.fromRow(await documentTable.read(tx, ctx, id)), asTemplate));
      await prepareDocument(tx, ctx, entry);
      await tx.insert(t.documents).values(documentMap.toRow(entry, ctx.orgId));
      return entry;
    }),
};

// ---- quotes and decision runs --------------------------------------------------------

const runCountSql = sql`(select count(*)::int from decision_runs r where r.quote_id = "quotes"."id")`;
const openFlagsSql = sql`(select count(*)::int from decision_runs r, jsonb_array_elements(coalesce(r.data->'flags', '[]'::jsonb)) f
  where r.quote_id = "quotes"."id" and f->>'status' = 'open')`;
const quoteColumns = {row: t.quotes, runCount: runCountSql.mapWith(Number), openFlags: openFlagsSql.mapWith(Number)};
const quoteOut = ({row, runCount, openFlags}) => ({...quoteMap.fromRow(row), runCount, openFlags});

const selectQuotes = (tx, ctx, ...conditions) =>
  tx
    .select(quoteColumns)
    .from(t.quotes)
    .where(and(eq(t.quotes.orgId, ctx.orgId), ...conditions));

const readQuote = async (tx, ctx, id) => quoteOut(await one(selectQuotes(tx, ctx, eq(t.quotes.id, id))));

async function lockQuote(tx, ctx, id) {
  const row = await one(
    tx
      .select()
      .from(t.quotes)
      .where(and(eq(t.quotes.orgId, ctx.orgId), eq(t.quotes.id, id)))
      .for('update'),
  );
  return quoteMap.fromRow(row);
}

async function saveQuote(tx, ctx, quote) {
  const {id, orgId, ...row} = quoteMap.toRow(quote, ctx.orgId);
  await tx
    .update(t.quotes)
    .set(row)
    .where(and(eq(t.quotes.orgId, ctx.orgId), eq(t.quotes.id, id)));
  return readQuote(tx, ctx, id);
}

class ExternalIdTaken extends Error {}

async function insertQuote(tx, ctx, input) {
  const [template] = input.templateId
    ? await tx
        .select()
        .from(t.templates)
        .where(and(eq(t.templates.orgId, ctx.orgId), eq(t.templates.id, String(input.templateId))))
    : [];
  const data = await rules.draftQuote(await readSettings(tx, ctx), template ? plain.fromRow(template) : null, input, {
    upsert: (contact) => upsertContact(tx, ctx, contact),
    get: (id) => findContact(tx, ctx, id),
  });
  // The settings row lock makes concurrent creates take numbers one after another.
  const [{number}] = await tx
    .update(t.orgSettings)
    .set({nextQuoteNumber: sql`${t.orgSettings.nextQuoteNumber} + 1`})
    .where(eq(t.orgSettings.orgId, ctx.orgId))
    .returning({number: sql`${t.orgSettings.nextQuoteNumber} - 1`.mapWith(Number)});
  const quote = record({...data, number, token: randomToken(), views: 0});
  const inserted = await tx
    .insert(t.quotes)
    .values(quoteMap.toRow(quote, ctx.orgId))
    .onConflictDoNothing({target: [t.quotes.orgId, t.quotes.externalId]})
    .returning({id: t.quotes.id});
  // Another request created this externalId first: roll back (and keep the number free).
  if (!inserted.length) throw new ExternalIdTaken();
  return {...quote, runCount: 0, openFlags: 0};
}

async function quoteByExternalId(tx, ctx, externalId) {
  const [found] = await selectQuotes(tx, ctx, eq(t.quotes.externalId, externalId));
  return found ? quoteOut(found) : null;
}

export const quotes = {
  list: (ctx, {status, contactId, q, externalId} = {}) =>
    withOrg(ctx.orgId, async (tx) => {
      const conditions = [];
      if (status) conditions.push(eq(t.quotes.status, status));
      if (contactId) conditions.push(eq(t.quotes.contactId, contactId));
      if (externalId) conditions.push(eq(t.quotes.externalId, externalId));
      if (q) {
        const haystack = sql`lower(${t.quotes.number}::text || ' ' || coalesce(${t.quotes.data}->>'title', '') || ' ' ||
          coalesce(${t.quotes.data}#>>'{customer,name}', '') || ' ' || coalesce(${t.quotes.data}#>>'{customer,phone}', ''))`;
        conditions.push(sql`strpos(${haystack}, ${String(q).toLowerCase()}) > 0`);
      }
      return (await selectQuotes(tx, ctx, ...conditions).orderBy(desc(t.quotes.seq))).map(quoteOut);
    }),
  get: (ctx, id) => withOrg(ctx.orgId, (tx) => readQuote(tx, ctx, id)),
  create: async (ctx, input) => {
    const externalId = input.externalId ? String(input.externalId) : '';
    const existing = () => withOrg(ctx.orgId, (tx) => quoteByExternalId(tx, ctx, externalId));
    if (externalId) {
      const found = await existing();
      if (found) return {quote: found, created: false};
    }
    try {
      return {quote: await withOrg(ctx.orgId, (tx) => insertQuote(tx, ctx, input)), created: true};
    } catch (error) {
      if (error instanceof ExternalIdTaken) return {quote: await existing(), created: false};
      throw error;
    }
  },
  update: (ctx, id, input) =>
    withOrg(ctx.orgId, async (tx) => {
      const quote = await lockQuote(tx, ctx, id);
      const changes = rules.quoteChanges(quote, input);
      return changes ? saveQuote(tx, ctx, Object.assign(quote, changes)) : readQuote(tx, ctx, id);
    }),
  remove: (ctx, id) =>
    withOrg(ctx.orgId, async (tx) => {
      await one(
        tx
          .delete(t.quotes)
          .where(and(eq(t.quotes.orgId, ctx.orgId), eq(t.quotes.id, id)))
          .returning({id: t.quotes.id}),
      );
    }),
  duplicate: (ctx, id) => withOrg(ctx.orgId, async (tx) => insertQuote(tx, ctx, rules.duplicateInput(await readQuote(tx, ctx, id)))),
  markSent: (ctx, id) =>
    withOrg(ctx.orgId, async (tx) => {
      const quote = await lockQuote(tx, ctx, id);
      const changes = rules.quoteSentChanges(quote);
      return changes ? saveQuote(tx, ctx, Object.assign(quote, changes)) : readQuote(tx, ctx, id);
    }),
  saveAsTemplate: (ctx, id, name) =>
    withOrg(ctx.orgId, async (tx) => {
      const quote = await readQuote(tx, ctx, id);
      const saved = record(pick(shapes.template, {...quote, name: name || quote.title}));
      await tx.insert(t.templates).values(plain.toRow(saved, ctx.orgId));
      return saved;
    }),
};

const runOut = (row) => ({id: row.id, at: row.at.toISOString(), ...row.data});

export const runs = {
  list: (ctx, quoteId) =>
    withOrg(ctx.orgId, async (tx) => {
      await lockQuote(tx, ctx, quoteId);
      const rows = await tx
        .select()
        .from(t.decisionRuns)
        .where(and(eq(t.decisionRuns.orgId, ctx.orgId), eq(t.decisionRuns.quoteId, quoteId)))
        .orderBy(asc(t.decisionRuns.seq));
      return rows.map(runOut);
    }),
  add: (ctx, quoteId, fields) =>
    withOrg(ctx.orgId, async (tx) => {
      await lockQuote(tx, ctx, quoteId);
      const saved = {id: randomUUID(), at: now(), ...fields};
      const {id, at, ...data} = saved;
      await tx.insert(t.decisionRuns).values({id, orgId: ctx.orgId, quoteId, at: new Date(at), data});
      await tx.execute(sql`delete from decision_runs where quote_id = ${quoteId} and seq not in
        (select seq from decision_runs where quote_id = ${quoteId} order by seq desc limit ${rules.MAX_RUNS})`);
      return saved;
    }),
  setFlag: (ctx, quoteId, runId, index, status) =>
    withOrg(ctx.orgId, async (tx) => {
      await lockQuote(tx, ctx, quoteId);
      const [row] = await tx
        .select()
        .from(t.decisionRuns)
        .where(and(eq(t.decisionRuns.orgId, ctx.orgId), eq(t.decisionRuns.quoteId, quoteId), eq(t.decisionRuns.id, runId)))
        .for('update');
      const flag = row?.data.flags?.[index];
      if (!flag) return null;
      flag.status = status;
      await tx.update(t.decisionRuns).set({data: row.data}).where(eq(t.decisionRuns.id, runId));
      return runOut(row);
    }),
};

// ---- files ---------------------------------------------------------------------------

const validFileId = (id) => typeof id === 'string' && /^[\w-]+$/.test(id);

export const files = {
  put: async (ctx, buffer, contentType) => {
    const id = randomToken();
    await putFile(id, buffer, contentType);
    await withOrg(ctx.orgId, (tx) => tx.insert(t.files).values({id, orgId: ctx.orgId, blobPath: `files/${id}`, contentType}));
    return id;
  },
  /** The file's bytes, or null when it does not exist or belongs to another business. */
  get: async (ctx, id) => {
    if (!validFileId(id)) return null;
    const [row] = await withOrg(ctx.orgId, (tx) =>
      tx
        .select()
        .from(t.files)
        .where(and(eq(t.files.orgId, ctx.orgId), eq(t.files.id, id))),
    );
    return row ? getFile(id) : null;
  },
  remove: async (ctx, id) => {
    if (!validFileId(id)) return;
    const removed = await withOrg(ctx.orgId, (tx) =>
      tx
        .delete(t.files)
        .where(and(eq(t.files.orgId, ctx.orgId), eq(t.files.id, id)))
        .returning({id: t.files.id}),
    );
    if (removed.length) await removeFile(id);
  },
};

// ---- links opened by customers -------------------------------------------------------

async function ownerOf(lookup, link) {
  if (typeof link !== 'string' || !link) return null;
  const db = await database();
  const {rows} = await db.execute(sql`select ${sql.raw(lookup)}(${link}) as org_id`);
  return rows[0]?.org_id ? {orgId: rows[0].org_id} : null;
}

async function lockByToken(tx, ctx, token) {
  return quoteMap.fromRow(
    await one(
      tx
        .select()
        .from(t.quotes)
        .where(and(eq(t.quotes.orgId, ctx.orgId), eq(t.quotes.token, token)))
        .for('update'),
    ),
  );
}

async function lockDocument(tx, ctx, token) {
  const query = tx
    .select()
    .from(t.documents)
    .where(and(eq(t.documents.orgId, ctx.orgId), eq(t.documents.token, token)));
  return documentMap.fromRow(await one(query.for('update')));
}

export const publicLinks = {
  quote: async (token) => {
    const ctx = await ownerOf('org_for_quote_token', token);
    if (!ctx) return null;
    return withOrg(ctx.orgId, async (tx) => {
      const [found] = await selectQuotes(tx, ctx, eq(t.quotes.token, token));
      if (!found) return null;
      const [card] = await tx
        .select({slug: t.cards.slug})
        .from(t.cards)
        .where(and(eq(t.cards.orgId, ctx.orgId), sql`(${t.cards.data}->>'isPrimary')::boolean`))
        .orderBy(desc(t.cards.seq))
        .limit(1);
      return {ctx, quote: quoteOut(found), settings: await readSettings(tx, ctx), cardSlug: card?.slug || null};
    });
  },
  quoteViewed: (ctx, token) =>
    withOrg(ctx.orgId, async (tx) => {
      const quote = await lockByToken(tx, ctx, token);
      return saveQuote(tx, ctx, Object.assign(quote, {views: (quote.views || 0) + 1, viewedAt: now()}));
    }),
  respondToQuote: (ctx, token, action, input, ip) =>
    withOrg(ctx.orgId, async (tx) => {
      const quote = await lockByToken(tx, ctx, token);
      return saveQuote(tx, ctx, Object.assign(quote, rules.quoteResponseChanges(quote, action, input, ip)));
    }),
  document: async (token) => {
    const ctx = await ownerOf('org_for_document_token', token);
    if (!ctx) return null;
    return withOrg(ctx.orgId, async (tx) => {
      const [row] = await tx
        .select()
        .from(t.documents)
        .where(and(eq(t.documents.orgId, ctx.orgId), eq(t.documents.token, token), eq(t.documents.isTemplate, false)));
      return row ? {ctx, doc: documentMap.fromRow(row), settings: await readSettings(tx, ctx)} : null;
    });
  },
  documentViewed: (ctx, token) =>
    withOrg(ctx.orgId, async (tx) => {
      const doc = await lockDocument(tx, ctx, token);
      return saveDocument(tx, ctx, Object.assign(doc, {views: (doc.views || 0) + 1, viewedAt: now()}));
    }),
  signDocument: (ctx, token, changes) =>
    withOrg(ctx.orgId, async (tx) => {
      const doc = await lockDocument(tx, ctx, token);
      if (doc.signature) throw fail(409, 'This document is already signed');
      return saveDocument(tx, ctx, Object.assign(doc, changes, {updatedAt: now()}));
    }),
  card: async (slug) => {
    const ctx = await ownerOf('org_for_card_slug', slug);
    if (!ctx) return null;
    return withOrg(ctx.orgId, async (tx) => {
      const [row] = await tx
        .select()
        .from(t.cards)
        .where(and(eq(t.cards.orgId, ctx.orgId), eq(t.cards.slug, slug)));
      return row ? {ctx, card: cardMap.fromRow(row)} : null;
    });
  },
  cardEvent: (ctx, slug, key) =>
    withOrg(ctx.orgId, async (tx) => {
      await tx
        .update(t.cards)
        .set({
          data: sql`jsonb_set(${t.cards.data}, array['stats', ${key}]::text[], to_jsonb(coalesce((${t.cards.data}#>>array['stats', ${key}]::text[])::int, 0) + 1))`,
        })
        .where(and(eq(t.cards.orgId, ctx.orgId), eq(t.cards.slug, slug)));
    }),
};
