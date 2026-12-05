// One business can never reach another's records: not by id, not by link, not by file,
// and not even with a raw query, because row-level security filters every statement.
import {sql} from 'drizzle-orm';
import {beforeAll, describe, expect, it} from 'vitest';
import * as data from '../lib/data/index.js';
import {createOrganization, withOrg} from '../lib/db/client.js';

const A = {orgId: 'org_a'};
const B = {orgId: 'org_b'};
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
let quoteA;
let docA;
let fileA;

beforeAll(async () => {
  await createOrganization(A.orgId, 'A');
  await createOrganization(B.orgId, 'B');
  quoteA = (await data.quotes.create(A, {title: 'A only', externalId: 'lead-a', customer: {name: 'Alice'}})).quote;
  await data.runs.add(A, quoteA.id, {summary: 'A run', flags: [{text: 'x', status: 'open'}]});
  docA = await data.documents.create(A, {title: 'A doc', kind: 'text', body: 'x', isTemplate: false, recipient: {name: 'Al'}});
  fileA = await data.files.put(A, PNG, 'image/png');
  await data.cards.create(A, {name: 'A card', slug: 'a-card', isPrimary: true});
  await data.settings.update(A, {businessName: 'A Ltd', webhookUrl: 'https://a.example.com/hook'});
});

it('runs on the Postgres store', () => {
  expect(process.env.STORE).toBe('pg');
});

describe('by id', () => {
  it('hides quotes, runs and documents of another business', async () => {
    await expect(data.quotes.get(B, quoteA.id)).rejects.toMatchObject({status: 404});
    await expect(data.quotes.update(B, quoteA.id, {title: 'hijack'})).rejects.toMatchObject({status: 404});
    await expect(data.quotes.remove(B, quoteA.id)).rejects.toMatchObject({status: 404});
    await expect(data.quotes.duplicate(B, quoteA.id)).rejects.toMatchObject({status: 404});
    await expect(data.runs.list(B, quoteA.id)).rejects.toMatchObject({status: 404});
    await expect(data.runs.add(B, quoteA.id, {summary: 'x'})).rejects.toMatchObject({status: 404});
    await expect(data.documents.get(B, docA.id)).rejects.toMatchObject({status: 404});
    expect((await data.quotes.get(A, quoteA.id)).title).toBe('A only');
  });

  it('lists only the business own records and settings', async () => {
    expect(await data.quotes.list(B)).toEqual([]);
    expect(await data.quotes.list(B, {externalId: 'lead-a'})).toEqual([]);
    expect(await data.documents.list(B)).toEqual([]);
    expect(await data.cards.list(B)).toEqual([]);
    expect(await data.settings.get(B)).not.toHaveProperty('businessName');
    expect((await data.quotes.list(A)).map((q) => q.id)).toEqual([quoteA.id]);
  });

  it('keeps externalId and quote numbers separate per business', async () => {
    const {quote, created} = await data.quotes.create(B, {title: 'B', externalId: 'lead-a'});
    expect(created).toBe(true);
    expect(quote.id).not.toBe(quoteA.id);
    expect(quote.number).toBe(quoteA.number);
  });

  it('never matches a contact of another business', async () => {
    const a = await data.contacts.upsert(A, {name: 'Shared', phone: '050-7777777'});
    const b = await data.contacts.upsert(B, {phone: '0507777777'});
    expect(b.created).toBe(true);
    expect(b.contact.id).not.toBe(a.contact.id);
  });
});

describe('by link', () => {
  it('opens a quote link in the context of the business that owns it', async () => {
    const found = await data.publicLinks.quote(quoteA.token);
    expect(found.ctx).toEqual(A);
    expect(found.settings.businessName).toBe('A Ltd');
    expect(found.cardSlug).toBe('a-card');
    await expect(data.publicLinks.quoteViewed(B, quoteA.token)).rejects.toMatchObject({status: 404});
  });

  it('opens document and card links in the owner context only', async () => {
    expect((await data.publicLinks.document(docA.token)).ctx).toEqual(A);
    expect((await data.publicLinks.card('a-card')).ctx).toEqual(A);
    await expect(data.publicLinks.signDocument(B, docA.token, {status: 'signed'})).rejects.toMatchObject({status: 404});
    expect(await data.publicLinks.quote('nope')).toBeNull();
  });

  it('keeps card addresses unique across businesses', async () => {
    await expect(data.cards.create(B, {name: 'B card', slug: 'a-card'})).rejects.toMatchObject({status: 409});
  });
});

describe('files', () => {
  it('serves a file only to the business that uploaded it', async () => {
    expect((await data.files.get(A, fileA)).buffer).toEqual(PNG);
    expect(await data.files.get(B, fileA)).toBeNull();
    await data.files.remove(B, fileA);
    expect(await data.files.get(A, fileA)).not.toBeNull();
  });
});

describe('row-level security', () => {
  it('filters raw queries to the business in app.org_id', async () => {
    const seen = await withOrg(B.orgId, async (tx) => (await tx.execute(sql`select org_id from quotes`)).rows);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((row) => row.org_id === B.orgId)).toBe(true);
    const files = await withOrg(B.orgId, async (tx) => (await tx.execute(sql`select id from files`)).rows);
    expect(files.map((row) => row.id)).not.toContain(fileA);
  });

  it('refuses to write a row for another business', async () => {
    await expect(
      withOrg(B.orgId, (tx) => tx.execute(sql`insert into templates (id, org_id) values ('t-x', ${A.orgId})`)),
    ).rejects.toThrow();
    await expect(
      withOrg(B.orgId, (tx) => tx.execute(sql`update quotes set status = 'declined' where org_id = ${A.orgId} returning id`)),
    ).resolves.toMatchObject({
      rows: [],
    });
  });

  it('sees nothing when no business is set', async () => {
    const rows = await withOrg('org_none', async (tx) => (await tx.execute(sql`select id from quotes`)).rows);
    expect(rows).toEqual([]);
  });
});

describe('quote numbers', () => {
  it('gives parallel creates distinct numbers one after another', async () => {
    const C = {orgId: await createOrganization('org_c')};
    const made = await Promise.all(Array.from({length: 25}, (_, i) => data.quotes.create(C, {title: `parallel ${i}`})));
    const numbers = made.map((m) => m.quote.number).sort((x, y) => x - y);
    expect(numbers).toEqual(Array.from({length: 25}, (_, i) => 1001 + i));
    expect((await data.settings.get(C)).nextQuoteNumber).toBe(1026);
  });

  it('creates a repeated externalId only once under parallel requests', async () => {
    const results = await Promise.all(Array.from({length: 5}, () => data.quotes.create(A, {title: 'dup', externalId: 'lead-race'})));
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.quote.id)).size).toBe(1);
  });
});
