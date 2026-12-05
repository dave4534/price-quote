// Generic list, create, read, update and delete for a store collection.
import {readJson, send} from '../http.js';
import {find, now, record} from '../records.js';
import {fail, pick} from '../schema.js';
import {mutate, readDb} from '../store.js';

export async function crud(req, res, collection, shape, [id], hooks = {}) {
  const view = hooks.view || ((_, x) => x);
  const method = req.method;
  if (!id) {
    if (method === 'GET') return send(res, 200, {data: (await readDb())[collection].map((x) => view(req, x))});
    if (method === 'POST') {
      const input = await readJson(req);
      const saved = await mutate((db) => {
        const entry = record(pick(shape, input));
        hooks.prepare?.(db, entry, input);
        db[collection].unshift(entry);
        return entry;
      });
      return send(res, 201, {data: view(req, saved)});
    }
  } else {
    if (method === 'GET') return send(res, 200, {data: view(req, find(await readDb(), collection, id))});
    if (method === 'PATCH') {
      const input = await readJson(req);
      const saved = await mutate((db) => {
        const entry = find(db, collection, id);
        Object.assign(entry, pick(shape, input, {partial: true}), {updatedAt: now()});
        hooks.prepare?.(db, entry, input);
        return entry;
      });
      return send(res, 200, {data: view(req, saved)});
    }
    if (method === 'DELETE') {
      await mutate((db) => {
        find(db, collection, id);
        db[collection] = db[collection].filter((x) => x.id !== id);
      });
      return send(res, 200, {ok: true});
    }
  }
  throw fail(405, 'Method not allowed');
}
