// Runs before every test file, before the app modules are imported.
// The store reads these at import time, so each test file gets its own empty data folder on disk.
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), 'quotedesk-test-'));
delete process.env.BLOB_READ_WRITE_TOKEN;
delete process.env.BLOB_STORE_ID;
delete process.env.VERCEL;
delete process.env.APP_PASSWORD;
delete process.env.GOOGLE_CLIENT_ID;
delete process.env.GOOGLE_CLIENT_SECRET;
process.env.API_KEY = 'test-api-key';
process.env.SESSION_SECRET = 'test-session-secret';
