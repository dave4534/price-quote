import * as data from '../data/index.js';
import {readJson, send} from '../http.js';
import {fail, shapes} from '../schema.js';
import {emit} from '../webhooks.js';
import {crud} from './crud.js';

export async function contacts(req, res, args) {
  if (req.method === 'POST' && !args.length) {
    const input = await readJson(req);
    if (!input.name && !input.phone && !input.email) throw fail(422, 'Send a name, phone or email');
    const ctx = data.contextOf(req);
    const {contact, created} = await data.contacts.upsert(ctx, input);
    if (created) await emit(ctx, 'contact.created', contact);
    return send(res, created ? 201 : 200, {data: contact});
  }
  return crud(req, res, data.contacts, shapes.contact, args);
}
