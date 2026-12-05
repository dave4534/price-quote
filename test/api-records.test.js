// Characterization tests for every record area the routes touch, so the data layer
// can be swapped (JSON document today, Postgres later) without changing behaviour.
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {client, startServer} from './http.js';

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let server;
let api;
let anon;

beforeAll(async () => {
  server = await startServer();
  api = client(server.base, {Authorization: `Bearer ${process.env.API_KEY}`});
  anon = client(server.base);
});
afterAll(() => server.close());

const created = async (path, body) => {
  const {status, data} = await api.post(path, body);
  expect(status).toBe(201);
  return data.data;
};

describe('contacts', () => {
  it('adds a contact, then matches it again by phone digits or email', async () => {
    const first = await api.post('v1/contacts', {name: 'Avi', phone: '052-111-2222', email: 'Avi@Example.com'});
    expect(first.status).toBe(201);
    const byPhone = await api.post('v1/contacts', {phone: '0521112222', notes: 'second call'});
    expect(byPhone.status).toBe(200);
    expect(byPhone.data.data).toMatchObject({id: first.data.data.id, name: 'Avi', notes: 'second call'});
    const byEmail = await api.post('v1/contacts', {email: 'avi@example.com'});
    expect(byEmail.data.data.id).toBe(first.data.data.id);
  });

  it('refuses a contact with no name, phone or email', async () => {
    expect((await api.post('v1/contacts', {notes: 'x'})).status).toBe(422);
  });

  it('reads, updates, lists and deletes a contact', async () => {
    const {data} = await api.post('v1/contacts', {name: 'Dina', phone: '053-000-0001'});
    const id = data.data.id;
    expect((await api.patch(`v1/contacts/${id}`, {type: 'business'})).data.data).toMatchObject({name: 'Dina', type: 'business'});
    expect((await api.get(`v1/contacts/${id}`)).data.data.type).toBe('business');
    expect((await api.get('v1/contacts')).data.data.map((c) => c.id)).toContain(id);
    expect((await api.del(`v1/contacts/${id}`)).status).toBe(200);
    expect((await api.get(`v1/contacts/${id}`)).status).toBe(404);
    expect((await api.del(`v1/contacts/${id}`)).status).toBe(404);
  });

  it('links a quote to a contact sent with it', async () => {
    const quote = await created('v1/quotes', {title: 'Bath', contact: {name: 'Rina', phone: '054-999-8888'}});
    expect(quote.contactId).toBeTruthy();
    expect(quote.customer).toMatchObject({name: 'Rina', phone: '054-999-8888'});
    const again = await created('v1/quotes', {title: 'Bath 2', contact: {phone: '0549998888'}});
    expect(again.contactId).toBe(quote.contactId);
    expect(again.customer.name).toBe('Rina');
  });
});

describe('templates', () => {
  it('creates a template and starts a quote from it', async () => {
    const template = await created('v1/templates', {
      name: 'Standard',
      title: 'Renovation',
      items: [{description: 'Work', qty: 3, price: 50}],
    });
    const quote = await created('v1/quotes', {templateId: template.id});
    expect(quote).toMatchObject({title: 'Renovation', templateId: template.id});
    expect(quote.items).toEqual([{description: 'Work', details: '', qty: 3, price: 50}]);
    expect((await api.post('v1/quotes', {templateId: 'missing'})).status).toBe(422);
  });

  it('saves a quote as a template', async () => {
    const quote = await created('v1/quotes', {title: 'Roof', items: [{description: 'Tar', qty: 1, price: 10}]});
    const template = await created(`v1/quotes/${quote.id}/save-as-template`, {name: 'Roof job'});
    expect(template).toMatchObject({name: 'Roof job', title: 'Roof'});
    expect((await api.get(`v1/templates/${template.id}`)).data.data.name).toBe('Roof job');
    expect((await api.patch(`v1/templates/${template.id}`, {name: 'Roof v2'})).data.data.name).toBe('Roof v2');
    expect((await api.del(`v1/templates/${template.id}`)).status).toBe(200);
  });
});

describe('quote list, actions and stats', () => {
  it('filters by status, externalId and search text', async () => {
    const quote = await created('v1/quotes', {title: 'Unique Pergola', externalId: 'ext-filter', customer: {name: 'Moshe'}});
    const search = await api.get('v1/quotes?q=pergola');
    expect(search.data.data.map((q) => q.id)).toEqual([quote.id]);
    expect((await api.get('v1/quotes?externalId=ext-filter')).data.data.map((q) => q.id)).toEqual([quote.id]);
    expect((await api.get(`v1/quotes?q=${quote.number}`)).data.data.map((q) => q.id)).toContain(quote.id);
    const drafts = (await api.get('v1/quotes?status=draft')).data.data;
    expect(drafts.every((q) => q.status === 'draft')).toBe(true);
  });

  it('lists newest first', async () => {
    const a = await created('v1/quotes', {title: 'Older'});
    const b = await created('v1/quotes', {title: 'Newer'});
    const ids = (await api.get('v1/quotes')).data.data.map((q) => q.id);
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
  });

  it('marks a quote sent according to whether it needs a signature', async () => {
    const signed = await created('v1/quotes', {title: 'S'});
    expect((await api.post(`v1/quotes/${signed.id}/mark-sent`)).data.data.status).toBe('awaiting_signature');
    const plain = await created('v1/quotes', {title: 'P', requireSignature: false});
    const sent = (await api.post(`v1/quotes/${plain.id}/mark-sent`)).data.data;
    expect(sent.status).toBe('to_send');
    expect(sent.sentAt).toBeTruthy();
  });

  it('deletes a quote', async () => {
    const quote = await created('v1/quotes', {title: 'Gone'});
    expect((await api.del(`v1/quotes/${quote.id}`)).status).toBe(200);
    expect((await api.get(`v1/quotes/${quote.id}`)).status).toBe(404);
    expect((await api.del(`v1/quotes/${quote.id}`)).status).toBe(404);
  });

  it('reports dashboard stats', async () => {
    const {status, data} = await api.get('v1/stats');
    expect(status).toBe(200);
    expect(data.data).toMatchObject({quotes: expect.any(Number), savedAmount: expect.any(Number), conversion: expect.any(Number)});
    expect(data.data.quotes).toBe((await api.get('v1/quotes')).data.data.length);
  });
});

describe('decision runs', () => {
  it('adds runs, counts open flags and lets a flag be checked', async () => {
    const quote = await created('v1/quotes', {title: 'Runs'});
    const run = await created(`v1/quotes/${quote.id}/runs`, {
      summary: 'first',
      flags: [{text: 'check price'}, {text: 'ok', status: 'checked'}],
    });
    expect(run).toMatchObject({id: expect.any(String), at: expect.any(String), summary: 'first', trigger: 'call'});
    let view = (await api.get(`v1/quotes/${quote.id}`)).data.data;
    expect(view).toMatchObject({runCount: 1, openFlags: 1});
    expect(view).not.toHaveProperty('runs');
    const flagged = await api.patch(`v1/quotes/${quote.id}/runs/${run.id}/flags/0`, {status: 'checked'});
    expect(flagged.status).toBe(200);
    expect(flagged.data.data.flags[0].status).toBe('checked');
    view = (await api.get('v1/quotes')).data.data.find((q) => q.id === quote.id);
    expect(view).toMatchObject({runCount: 1, openFlags: 0});
    expect((await api.patch(`v1/quotes/${quote.id}/runs/${run.id}/flags/9`, {status: 'checked'})).status).toBe(404);
    expect((await api.patch(`v1/quotes/${quote.id}/runs/${run.id}/flags/0`, {status: 'bad'})).status).toBe(422);
  });

  it('keeps only the last 50 runs, oldest first, and leaves them out of duplicates', async () => {
    const quote = await created('v1/quotes', {title: 'Many runs'});
    for (let i = 0; i < 52; i += 1) await created(`v1/quotes/${quote.id}/runs`, {summary: `run ${i}`});
    const runs = (await api.get(`v1/quotes/${quote.id}/runs`)).data.data;
    expect(runs).toHaveLength(50);
    expect(runs[0].summary).toBe('run 2');
    expect(runs[49].summary).toBe('run 51');
    const copy = (await api.post(`v1/quotes/${quote.id}/duplicate`)).data.data;
    expect(copy.runCount).toBe(0);
    expect((await api.get(`v1/quotes/${copy.id}/runs`)).data.data).toEqual([]);
  });

  it('returns 404 for runs of a missing quote', async () => {
    expect((await api.get('v1/quotes/nope/runs')).status).toBe(404);
    expect((await api.post('v1/quotes/nope/runs', {summary: 'x'})).status).toBe(404);
  });
});

describe('settings', () => {
  it('starts with defaults and saves changes', async () => {
    const before = (await api.get('v1/settings')).data.data;
    expect(before).toMatchObject({vatRate: 18, pdfColor: '#1f0303'});
    const {data} = await api.patch('v1/settings', {businessName: 'Avi Renovations', webhookUrl: 'https://hooks.example.com/x'});
    expect(data.data).toMatchObject({
      businessName: 'Avi Renovations',
      webhookUrl: 'https://hooks.example.com/x',
      webhookSecret: expect.any(String),
    });
    const secret = data.data.webhookSecret;
    expect((await api.patch('v1/settings', {phone: '03-1234567'})).data.data).toMatchObject({
      webhookSecret: secret,
      businessName: 'Avi Renovations',
    });
    await api.patch('v1/settings', {webhookUrl: ''});
  });

  it('uses the next quote number from settings', async () => {
    await api.patch('v1/settings', {nextQuoteNumber: 5000});
    const quote = await created('v1/quotes', {title: 'Numbered'});
    expect(quote.number).toBe(5000);
    expect((await api.get('v1/settings')).data.data.nextQuoteNumber).toBe(5001);
  });
});

describe('files', () => {
  it('uploads, reads and deletes an image checked by its bytes', async () => {
    const upload = await fetch(`${server.base}/api/v1/files?type=image/png`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${process.env.API_KEY}`},
      body: PNG,
    });
    expect(upload.status).toBe(201);
    const {id} = (await upload.json()).data;
    const read = await fetch(`${server.base}/api/v1/files/${id}`, {headers: {Authorization: `Bearer ${process.env.API_KEY}`}});
    expect(read.status).toBe(200);
    expect(Buffer.from(await read.arrayBuffer())).toEqual(PNG);
    expect((await api.del(`v1/files/${id}`)).status).toBe(200);
    expect((await api.get(`v1/files/${id}`)).status).toBe(404);
  });

  it('refuses a file whose bytes do not match its type', async () => {
    const upload = await fetch(`${server.base}/api/v1/files?type=application/pdf`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${process.env.API_KEY}`},
      body: PNG,
    });
    expect(upload.status).toBe(415);
  });
});

describe('business cards', () => {
  it('gives a card a slug and stats, and keeps slugs unique', async () => {
    const card = await created('v1/cards', {name: 'Avi', slug: 'Avi Renovations!'});
    expect(card).toMatchObject({slug: 'avi-renovations', stats: {views: 0, call: 0}});
    expect((await api.post('v1/cards', {name: 'Other', slug: 'avi-renovations'})).status).toBe(409);
    const auto = await created('v1/cards', {name: 'No slug'});
    expect(auto.slug).toMatch(/^card-[a-z0-9]+$/);
    expect((await api.patch(`v1/cards/${auto.id}`, {slug: 'avi-renovations'})).status).toBe(409);
  });

  it('keeps one primary card, shown on public quotes', async () => {
    const a = await created('v1/cards', {name: 'A', slug: 'primary-a', isPrimary: true});
    const b = await created('v1/cards', {name: 'B', slug: 'primary-b', isPrimary: true});
    expect((await api.get(`v1/cards/${a.id}`)).data.data.isPrimary).toBe(false);
    expect((await api.get(`v1/cards/${b.id}`)).data.data.isPrimary).toBe(true);
    const quote = await created('v1/quotes', {title: 'With card'});
    const token = quote.url.split('/q/')[1];
    expect((await anon.get(`public/quotes/${token}`)).data.data.cardSlug).toBe('primary-b');
  });

  it('shows a card publicly, counts views and events, and serves only its own images', async () => {
    const upload = await fetch(`${server.base}/api/v1/files?type=image/png`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${process.env.API_KEY}`},
      body: PNG,
    });
    const logoId = (await upload.json()).data.id;
    const other = await fetch(`${server.base}/api/v1/files?type=image/png`, {
      method: 'POST',
      headers: {Authorization: `Bearer ${process.env.API_KEY}`},
      body: PNG,
    });
    const otherId = (await other.json()).data.id;
    const card = await created('v1/cards', {name: 'Public card', slug: 'public-card', phone: '050-1', logoId});
    const shown = await anon.get('public/cards/public-card');
    expect(shown.status).toBe(200);
    expect(shown.data.data).toMatchObject({name: 'Public card', slug: 'public-card'});
    expect(shown.data.data).not.toHaveProperty('stats');
    expect(shown.data.data).not.toHaveProperty('id');
    await anon.post('public/cards/public-card/event', {type: 'call'});
    await anon.post('public/cards/public-card/event', {type: 'nonsense'});
    expect((await api.get(`v1/cards/${card.id}`)).data.data.stats).toMatchObject({views: 1, call: 1});
    expect((await anon.get(`public/cards/public-card/image/${logoId}`)).status).toBe(200);
    expect((await anon.get(`public/cards/public-card/image/${otherId}`)).status).toBe(404);
    const vcard = await anon.get('public/cards/public-card/vcard');
    expect(vcard.data).toContain('FN:Public card');
    expect((await anon.get('public/cards/missing-card')).status).toBe(404);
  });
});

describe('documents', () => {
  it('creates a text document with a link and the contact as recipient', async () => {
    const contact = (await api.post('v1/contacts', {name: 'Yael', phone: '055-1', email: 'y@example.com'})).data.data;
    const doc = await created('v1/documents', {title: 'Agreement', body: 'Terms', contactId: contact.id});
    expect(doc).toMatchObject({status: 'draft', views: 0, hasPassword: false, recipient: {name: 'Yael', phone: '055-1'}});
    expect(doc.url).toMatch(/\/d\/[\w-]+$/);
    expect(doc).not.toHaveProperty('passwordHash');
  });

  it('shows a document publicly, counts views, and locks it once signed', async () => {
    const doc = await created('v1/documents', {title: 'Sign me', body: 'Text', recipient: {name: 'Gal'}});
    const token = doc.url.split('/d/')[1];
    const shown = await anon.get(`public/documents/${token}`);
    expect(shown.data.data).toMatchObject({title: 'Sign me', recipientName: 'Gal', status: 'draft'});
    expect((await api.get(`v1/documents/${doc.id}`)).data.data.views).toBe(1);
    expect((await api.post(`v1/documents/${doc.id}/mark-sent`)).data.data.status).toBe('sent');
    const signed = await anon.post(`public/documents/${token}/sign`, {name: 'Gal', signature: SIGNATURE});
    expect(signed.status).toBe(200);
    expect(signed.data.data.status).toBe('signed');
    expect((await anon.post(`public/documents/${token}/sign`, {name: 'Gal', signature: SIGNATURE})).status).toBe(409);
    expect((await api.patch(`v1/documents/${doc.id}`, {title: 'Changed'})).status).toBe(409);
    expect((await api.post(`v1/documents/${doc.id}/mark-sent`)).data.data.status).toBe('signed');
  });

  it('asks for the password of a protected document', async () => {
    const doc = await created('v1/documents', {title: 'Secret', body: 'x', password: 'open sesame'});
    expect(doc.hasPassword).toBe(true);
    const token = doc.url.split('/d/')[1];
    expect((await anon.get(`public/documents/${token}`)).status).toBe(401);
    expect((await anon.get(`public/documents/${token}`, {'X-Document-Password': 'open sesame'})).status).toBe(200);
    const cleared = await api.patch(`v1/documents/${doc.id}`, {password: ''});
    expect(cleared.data.data.hasPassword).toBe(false);
  });

  it('duplicates a document and saves one as a template, which has no public link', async () => {
    const doc = await created('v1/documents', {title: 'Base', body: 'x', recipient: {name: 'Noa'}});
    const copy = await created(`v1/documents/${doc.id}/duplicate`);
    expect(copy).toMatchObject({title: 'Base', status: 'draft', isTemplate: false});
    expect(copy.url).not.toBe(doc.url);
    const template = await created(`v1/documents/${doc.id}/save-as-template`);
    expect(template).toMatchObject({isTemplate: true, recipient: {name: ''}});
    expect((await anon.get(`public/documents/${template.url.split('/d/')[1]}`)).status).toBe(404);
    expect((await api.del(`v1/documents/${copy.id}`)).status).toBe(200);
    expect((await api.get('v1/documents')).data.data.map((d) => d.id)).not.toContain(copy.id);
  });
});
