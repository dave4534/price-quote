import * as data from '../data/index.js';
import {readJson, send} from '../http.js';
import {fail, pick, shapes} from '../schema.js';
import {settingsView} from '../views.js';

export async function settings(req, res) {
  const ctx = data.contextOf(req);
  if (req.method === 'PATCH') {
    const input = await readJson(req);
    await data.settings.update(ctx, pick(shapes.settings, input, {partial: true}));
  } else if (req.method !== 'GET') throw fail(405, 'Method not allowed');
  return send(res, 200, {data: settingsView(await data.settings.get(ctx))});
}
