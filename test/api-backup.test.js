// The nightly backup: only Vercel Cron (holding CRON_SECRET) may run it, it saves every record,
// and it keeps the last 30 days of snapshots.
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {runBackup} from '../lib/backup.js';
import {getBackup, listBackups, putBackup} from '../lib/store.js';
import {client, startServer} from './http.js';

let server;
let api;

beforeAll(async () => {
  process.env.CRON_SECRET = 'test-cron-secret';
  server = await startServer();
  api = client(server.base, {Authorization: `Bearer ${process.env.API_KEY}`});
  expect((await api.post('v1/quotes', {title: 'Backed up', customer: {name: 'Dave Fake'}})).status).toBe(201);
});
afterAll(() => server.close());

describe('cron backup', () => {
  it('refuses callers without the cron secret', async () => {
    expect((await client(server.base).get('cron/backup')).status).toBe(401);
    expect((await api.get('cron/backup')).status).toBe(401);
  });

  it('saves a snapshot that holds the quotes', async () => {
    const cron = client(server.base, {Authorization: 'Bearer test-cron-secret'});
    const {status, data} = await cron.get('cron/backup');
    expect(status).toBe(200);
    expect(data.data.name).toMatch(/^\d{4}-\d{2}-\d{2}\.json$/);
    const snap = JSON.parse(await getBackup(data.data.name));
    expect(snap.format).toBe('quotedesk-backup/1');
    const quotes = snap.store === 'pg' ? snap.postgres.quotes.map((q) => q.data.title) : snap.json.quotes.map((q) => q.title);
    expect(quotes).toContain('Backed up');
    if (snap.store === 'pg') expect(snap.postgres.organizations.length).toBeGreaterThan(0);
  });

  it('drops snapshots older than 30 days and keeps newer ones', async () => {
    await putBackup('2026-01-01.json', '{}');
    await putBackup('2026-11-20.json', '{}');
    const {removed} = await runBackup(new Date('2026-12-05T01:30:00Z'));
    expect(removed).toEqual(['2026-01-01.json']);
    const names = await listBackups();
    expect(names).toContain('2026-11-20.json');
    expect(names).toContain('2026-12-05.json');
    expect(names).not.toContain('2026-01-01.json');
  });
});
