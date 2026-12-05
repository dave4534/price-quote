// Runs lib/router.js behind a real local HTTP server so requests go through the same
// body parsing, headers and cookies as in production.
import {createServer} from 'node:http';
import handler from '../lib/router.js';

export async function startServer() {
  const server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {base, close: () => new Promise((resolve) => server.close(resolve))};
}

/** A tiny client that keeps cookies between calls, like a browser would. */
export function client(base, defaults = {}) {
  const jar = new Map();
  async function call(method, path, body, headers = {}) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await fetch(`${base}/api/${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
        ...(cookie ? {Cookie: cookie} : {}),
        ...defaults,
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    for (const line of response.headers.getSetCookie()) {
      const [pair, ...attrs] = line.split(';');
      const [name, value] = pair.split('=');
      if (attrs.some((a) => /max-age=0$/i.test(a.trim())) || !value) jar.delete(name);
      else jar.set(name, value);
    }
    const type = response.headers.get('content-type') || '';
    const data = type.includes('json') ? await response.json() : await response.text();
    return {status: response.status, data};
  }
  return {
    jar,
    get: (path, headers) => call('GET', path, undefined, headers),
    post: (path, body = {}, headers) => call('POST', path, body, headers),
    patch: (path, body = {}, headers) => call('PATCH', path, body, headers),
    del: (path, headers) => call('DELETE', path, undefined, headers),
  };
}
