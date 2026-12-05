import {randomToken} from '../auth.js';
import {readJson, send} from '../http.js';
import {fail, pick, shapes} from '../schema.js';
import {mutate, readDb} from '../store.js';
import {settingsView} from '../views.js';

export async function settings(req, res) {
  if (req.method === 'PATCH') {
    const input = await readJson(req);
    await mutate((db) => {
      Object.assign(db.settings, pick(shapes.settings, input, {partial: true}));
      if (db.settings.webhookUrl) db.settings.webhookSecret ||= randomToken(24);
    });
  } else if (req.method !== 'GET') throw fail(405, 'Method not allowed');
  return send(res, 200, {data: settingsView((await readDb()).settings)});
}
