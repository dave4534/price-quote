// Postgres schema (Drizzle). Every business record carries org_id; row-level security
// lets the app role see only rows whose org_id matches app.org_id, which lib/db/client.js
// sets at the start of every transaction. Record fields that are not searched or
// constrained are kept in a `data` jsonb column, in the same shape the JSON store uses.
import {sql} from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

export const APP_ROLE = 'quotedesk_app';
const sameOrg = sql`org_id = current_setting('app.org_id', true)`;
const tenantPolicy = () => pgPolicy('org_isolation', {for: 'all', to: APP_ROLE, using: sameOrg, withCheck: sameOrg});

const id = () => text('id').primaryKey();
const orgId = () =>
  text('org_id')
    .notNull()
    .references(() => organizations.id, {onDelete: 'cascade'});
const seq = () => bigint('seq', {mode: 'number'}).generatedAlwaysAsIdentity();
const createdAt = () => timestamp('created_at', {withTimezone: true, mode: 'date'}).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', {withTimezone: true, mode: 'date'}).notNull().defaultNow();
const data = () => jsonb('data').notNull().default({});

export const organizations = pgTable('organizations', {id: id(), name: text('name').notNull().default(''), createdAt: createdAt()}, () => [
  pgPolicy('own_org', {for: 'select', to: APP_ROLE, using: sql`id = current_setting('app.org_id', true)`}),
]);

// People sign in once and may belong to several businesses. Not used yet: sign-in still runs on
// the JSON store. RLS is on with no policy, so the app role cannot read it until sign-in moves here.
export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull().unique(),
  name: text('name').notNull().default(''),
  data: data(),
  createdAt: createdAt(),
}).enableRLS();

export const memberships = pgTable(
  'memberships',
  {
    orgId: orgId(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    role: text('role').notNull().default('member'),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({columns: [t.orgId, t.userId]}), tenantPolicy()],
);

export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull().default(''),
    keyHash: text('key_hash').notNull().unique(),
    createdAt: createdAt(),
    lastUsedAt: timestamp('last_used_at', {withTimezone: true, mode: 'date'}),
  },
  (t) => [index('api_keys_org_idx').on(t.orgId), tenantPolicy()],
);

export const orgSettings = pgTable(
  'org_settings',
  {
    orgId: text('org_id')
      .primaryKey()
      .references(() => organizations.id, {onDelete: 'cascade'}),
    nextQuoteNumber: integer('next_quote_number').notNull().default(1001),
    vatRate: doublePrecision('vat_rate'),
    webhookUrl: text('webhook_url'),
    webhookSecret: text('webhook_secret'),
    // Business details, PDF look and default texts: everything else on the settings page.
    branding: jsonb('branding').notNull().default({}),
  },
  () => [tenantPolicy()],
);

const record = (name, columns = {}, extra = () => []) =>
  pgTable(name, {id: id(), orgId: orgId(), seq: seq(), ...columns, data: data(), createdAt: createdAt(), updatedAt: updatedAt()}, (t) => [
    index(`${name}_org_idx`).on(t.orgId, t.seq),
    ...extra(t),
    tenantPolicy(),
  ]);

export const contacts = record('contacts');
export const templates = record('templates');

export const quotes = record(
  'quotes',
  {
    number: integer('number').notNull(),
    token: text('token').notNull().unique(),
    externalId: text('external_id'),
    status: text('status').notNull().default('draft'),
    contactId: text('contact_id').notNull().default(''),
  },
  (t) => [unique('quotes_org_number_key').on(t.orgId, t.number), unique('quotes_org_external_id_key').on(t.orgId, t.externalId)],
);

export const decisionRuns = pgTable(
  'decision_runs',
  {
    id: id(),
    orgId: orgId(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => quotes.id, {onDelete: 'cascade'}),
    seq: seq(),
    at: timestamp('at', {withTimezone: true, mode: 'date'}).notNull().defaultNow(),
    data: data(),
  },
  (t) => [index('decision_runs_quote_idx').on(t.quoteId, t.seq), tenantPolicy()],
);

export const documents = record('documents', {
  token: text('token').notNull().unique(),
  isTemplate: boolean('is_template').notNull().default(false),
});

export const cards = record('cards', {slug: text('slug').notNull().unique()});

// Uploaded files: the bytes stay in Blob (or ./.data locally); this row says which business owns them.
export const files = pgTable(
  'files',
  {
    id: id(),
    orgId: orgId(),
    blobPath: text('blob_path').notNull(),
    contentType: text('content_type').notNull().default(''),
    createdAt: createdAt(),
  },
  (t) => [index('files_org_idx').on(t.orgId), tenantPolicy()],
);
