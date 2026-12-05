import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {client, startServer} from './http.js';

const SIGNATURE = 'data:image/png;base64,iVBORw0KGgo=';
let server;
let api;
let anon;

beforeAll(async () => {
  server = await startServer();
  api = client(server.base, {Authorization: `Bearer ${process.env.API_KEY}`});
  anon = client(server.base);
});
afterAll(() => server.close());

const newQuote = async (input = {}) => {
  const {status, data} = await api.post('v1/quotes', {
    title: 'Kitchen',
    items: [{description: 'Tiles', qty: 2, price: 100}],
    vatMode: 'add',
    customer: {name: 'Dana', phone: '050-0000000'},
    ...input,
  });
  expect(status).toBe(201);
  return data.data;
};
const tokenOf = (quote) => quote.url.split('/q/')[1];

describe('API access', () => {
  it('refuses v1 without credentials', async () => {
    expect((await anon.get('v1/quotes')).status).toBe(401);
  });

  it('refuses a wrong API key', async () => {
    expect((await anon.get('v1/quotes', {Authorization: 'Bearer wrong'})).status).toBe(401);
  });

  it('accepts the right API key', async () => {
    const {status, data} = await api.get('v1/quotes');
    expect(status).toBe(200);
    expect(Array.isArray(data.data)).toBe(true);
  });

  it('refuses cross-origin writes from browsers', async () => {
    const {status} = await anon.post('auth/logout', {}, {Origin: 'https://evil.example'});
    expect(status).toBe(403);
  });
});

describe('quotes', () => {
  it('creates a quote with totals, a number and a public link', async () => {
    const quote = await newQuote();
    expect(quote).toMatchObject({title: 'Kitchen', status: 'draft', number: expect.any(Number), views: 0});
    expect(quote.totals).toMatchObject({subtotal: 200, vat: 36, total: 236});
    expect(quote.url).toMatch(/\/q\/[\w-]+$/);
  });

  it('numbers quotes one after another', async () => {
    const a = await newQuote();
    const b = await newQuote();
    expect(b.number).toBe(a.number + 1);
  });

  it('never creates a quote as signed', async () => {
    expect((await newQuote({status: 'signed'})).status).toBe('draft');
  });

  it('returns the existing quote for a repeated externalId', async () => {
    const first = await newQuote({externalId: 'lead-1'});
    const again = await api.post('v1/quotes', {externalId: 'lead-1', title: 'Other'});
    expect(again.status).toBe(200);
    expect(again.data.data.id).toBe(first.id);
  });

  it('updates a quote and recalculates totals', async () => {
    const quote = await newQuote();
    const {status, data} = await api.patch(`v1/quotes/${quote.id}`, {discount: 10, discountType: 'percent'});
    expect(status).toBe(200);
    expect(data.data.totals).toMatchObject({discount: 20, net: 180, total: 212.4});
    expect(data.data.title).toBe('Kitchen');
  });

  it('refuses to mark a quote signed by hand', async () => {
    const quote = await newQuote();
    expect((await api.patch(`v1/quotes/${quote.id}`, {status: 'signed'})).status).toBe(422);
  });

  it('duplicates a quote as a fresh draft', async () => {
    const quote = await newQuote({externalId: 'dup-src'});
    const {status, data} = await api.post(`v1/quotes/${quote.id}/duplicate`);
    expect(status).toBe(201);
    expect(data.data).toMatchObject({title: 'Kitchen', status: 'draft', views: 0});
    expect(data.data.id).not.toBe(quote.id);
    expect(data.data.number).not.toBe(quote.number);
    expect(data.data.url).not.toBe(quote.url);
    expect(data.data.externalId).toBe('');
    expect(data.data.items).toEqual(quote.items);
  });

  it('returns 404 for a missing quote', async () => {
    expect((await api.get('v1/quotes/nope')).status).toBe(404);
  });
});

describe('public quote link', () => {
  it('shows the quote without signing in and counts the view', async () => {
    const quote = await newQuote();
    const {status, data} = await anon.get(`public/quotes/${tokenOf(quote)}`);
    expect(status).toBe(200);
    expect(data.data).toMatchObject({number: quote.number, total: 236, customerName: 'Dana', expired: false});
    expect(data.data).not.toHaveProperty('customer');
    expect((await api.get(`v1/quotes/${quote.id}`)).data.data.views).toBe(1);
  });

  it('lets the customer sign, then locks the quote', async () => {
    const quote = await newQuote();
    const signed = await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: 'Dana', signature: SIGNATURE});
    expect(signed.status).toBe(200);
    expect(signed.data.data.status).toBe('signed');
    expect(signed.data.data.signedAt).toBeTruthy();

    expect((await api.patch(`v1/quotes/${quote.id}`, {title: 'Changed'})).status).toBe(409);
    expect((await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: 'Dana', signature: SIGNATURE})).status).toBe(409);
    expect((await api.get(`v1/quotes/${quote.id}`)).data.data.title).toBe('Kitchen');
  });

  it('requires a signer name and a PNG signature', async () => {
    const quote = await newQuote();
    expect((await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: '', signature: SIGNATURE})).status).toBe(422);
    expect((await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: 'Dana', signature: 'not-an-image'})).status).toBe(422);
  });

  it('lets the customer decline', async () => {
    const quote = await newQuote();
    const {status, data} = await anon.post(`public/quotes/${tokenOf(quote)}/decline`);
    expect(status).toBe(200);
    expect(data.data.status).toBe('declined');
  });

  it('refuses to sign an expired quote', async () => {
    const quote = await newQuote({date: '2020-01-01', expiry: '2020-01-31'});
    expect((await anon.get(`public/quotes/${tokenOf(quote)}`)).data.data.expired).toBe(true);
    const {status, data} = await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: 'Dana', signature: SIGNATURE});
    expect(status).toBe(409);
    expect(data.error).toMatch(/expired/);
  });

  it('refuses to sign a quote that does not ask for a signature', async () => {
    const quote = await newQuote({requireSignature: false});
    expect((await anon.post(`public/quotes/${tokenOf(quote)}/sign`, {name: 'Dana', signature: SIGNATURE})).status).toBe(409);
  });

  it('returns 404 for an unknown link', async () => {
    expect((await anon.get('public/quotes/nope')).status).toBe(404);
  });
});
