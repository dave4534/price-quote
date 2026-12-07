// Loads quote templates from a JSON file into a QuoteDesk instance through its API.
// The file holds a business's own content, so it lives outside this public repository.
//
//   API_KEY=... node scripts/import-templates.js <templates.json> <base url>
//
// For a preview behind Vercel's Deployment Protection, run it under `vercel env run`, which
// supplies VERCEL_OIDC_TOKEN; it is sent as the trusted-sources header.
//
// Each entry: {name, title, items, vatMode, vatRate, notes, terms, images: [paths relative to the file]}.
// Images are uploaded first and the template keeps their ids. Running it twice adds the templates twice.
import {readFile} from 'node:fs/promises';
import path from 'node:path';

const [file, base] = process.argv.slice(2);
const key = process.env.API_KEY;
if (!file || !base || !key) {
  console.error('Usage: API_KEY=... node scripts/import-templates.js <templates.json> <base url>');
  process.exit(1);
}

const api = async (route, init = {}) => {
  const oidc = process.env.VERCEL_OIDC_TOKEN ? {'x-vercel-trusted-oidc-idp-token': process.env.VERCEL_OIDC_TOKEN} : {};
  const res = await fetch(new URL(`/api/v1/${route}`, base), {
    ...init,
    headers: {authorization: `Bearer ${key}`, ...oidc, ...init.headers},
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${init.method || 'GET'} ${route}: ${res.status} ${body.error || ''}`);
  return body.data;
};

const types = {'.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp'};
const templates = JSON.parse(await readFile(file, 'utf8'));
const uploaded = new Map();

for (const {images = [], ...template} of templates) {
  const imageIds = [];
  for (const image of images) {
    const full = path.resolve(path.dirname(file), image);
    if (!uploaded.has(full)) {
      const type = types[path.extname(full).toLowerCase()];
      const saved = await api(`files?type=${encodeURIComponent(type)}`, {method: 'POST', body: await readFile(full)});
      uploaded.set(full, saved.id);
    }
    imageIds.push(uploaded.get(full));
  }
  const saved = await api('templates', {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({...template, imageIds}),
  });
  console.log(`${saved.id}  ${saved.name}`);
}
