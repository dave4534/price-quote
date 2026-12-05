// Generic list, create, read, update and delete over one data-module collection,
// given as the collection itself or by name (router.js passes 'templates').
import * as data from '../data/index.js';
import {fail, readJson, send} from '../http.js';
import {pick} from '../schema.js';

export async function crud(req, res, collection, shape, [id], hooks = {}) {
  const records = typeof collection === 'string' ? data[collection] : collection;
  const view = hooks.view || ((_, x) => x);
  const ctx = data.contextOf(req);
  const method = req.method;
  if (!id) {
    if (method === 'GET') return send(res, 200, {data: (await records.list(ctx)).map((x) => view(req, x))});
    if (method === 'POST') {
      const input = await readJson(req);
      return send(res, 201, {data: view(req, await records.create(ctx, pick(shape, input), input))});
    }
  } else {
    if (method === 'GET') return send(res, 200, {data: view(req, await records.get(ctx, id))});
    if (method === 'PATCH') {
      const input = await readJson(req);
      return send(res, 200, {data: view(req, await records.update(ctx, id, pick(shape, input, {partial: true}), input))});
    }
    if (method === 'DELETE') {
      await records.remove(ctx, id);
      return send(res, 200, {ok: true});
    }
  }
  throw fail(405, 'Method not allowed');
}
