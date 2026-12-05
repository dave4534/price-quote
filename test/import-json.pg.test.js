// Copying the JSON document into Postgres keeps every record exactly as the app sees it,
// and keeps the links customers already have (quote tokens, document tokens, card slugs).
import {beforeAll, describe, expect, it} from 'vitest';
import * as json from '../lib/data/json.js';
import * as pg from '../lib/data/pg.js';
import {importJson} from '../lib/db/import-json.js';
import {readDb} from '../lib/store.js';

const J = {orgId: 'org_1'};
const P = {orgId: 'org_imported'};
let quote;
let doc;
let card;

beforeAll(async () => {
  await json.settings.update(J, {businessName: 'Avishai Fake Ltd', vatRate: 18});
  await json.contacts.create(J, {name: 'Dave Fake', phone: '050-000-0000'});
  await json.templates.create(J, {name: 'Leak check', items: [{description: 'Visit', price: 350}]});
  await json.quotes.create(J, {title: 'Older quote', customer: {name: 'Dave Fake'}});
  quote = (
    await json.quotes.create(J, {
      title: 'Leak check at Dave Fake',
      externalId: 'call-1',
      customer: {name: 'Dave Fake', phone: '050-000-0000'},
    })
  ).quote;
  await json.runs.add(J, quote.id, {summary: 'AI read the call', flags: [{text: 'check price', status: 'open'}]});
  doc = await json.documents.create(J, {title: 'Warranty', kind: 'text', body: 'x', isTemplate: false, recipient: {name: 'Dave Fake'}});
  card = await json.cards.create(J, {name: 'Avishai', slug: 'avishai-fake', isPrimary: true});
  await importJson(await readDb(), {orgId: P.orgId, fileIds: ['file-a']});
});

describe('import from the JSON document', () => {
  it('copies every record exactly as the app reads it, newest first', async () => {
    for (const area of ['contacts', 'templates', 'quotes', 'documents', 'cards']) {
      expect(await pg[area].list(P)).toEqual(await json[area].list(J));
    }
    expect(await pg.runs.list(P, quote.id)).toEqual(await json.runs.list(J, quote.id));
  });

  it('copies settings, including the next quote number', async () => {
    expect(await pg.settings.get(P)).toMatchObject({
      businessName: 'Avishai Fake Ltd',
      nextQuoteNumber: (await json.settings.get(J)).nextQuoteNumber,
    });
  });

  it('keeps customer links working', async () => {
    expect((await pg.publicLinks.quote(quote.token)).quote.title).toBe('Leak check at Dave Fake');
    expect((await pg.publicLinks.document(doc.token))?.ctx.orgId).toBe(P.orgId);
    expect((await pg.publicLinks.quote(quote.token)).cardSlug).toBe(card.slug);
  });

  it('refuses to copy twice into the same business', async () => {
    await expect(importJson(await readDb(), {orgId: P.orgId})).rejects.toThrow(/already has/);
  });
});
