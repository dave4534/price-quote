import {readJson, send} from '../http.js';
import {now, record} from '../records.js';
import {fail, pick, shapes} from '../schema.js';
import {mutate} from '../store.js';
import {emit} from '../webhooks.js';
import {crud} from './crud.js';

// Matches an existing contact by phone digits or email, else adds a new one.
export function upsertContact(db, input) {
  const data = pick(shapes.contact, input);
  const digits = data.phone.replace(/\D/g, '');
  const existing = db.contacts.find(
    (c) => (digits && c.phone.replace(/\D/g, '') === digits) || (data.email && c.email.toLowerCase() === data.email.toLowerCase()),
  );
  if (existing) {
    for (const [key, value] of Object.entries(pick(shapes.contact, input, {partial: true}))) if (value) existing[key] = value;
    existing.updatedAt = now();
    return {contact: existing, created: false};
  }
  const contact = record(data);
  db.contacts.unshift(contact);
  return {contact, created: true};
}

export async function contacts(req, res, args) {
  if (req.method === 'POST' && !args.length) {
    const input = await readJson(req);
    if (!input.name && !input.phone && !input.email) throw fail(422, 'Send a name, phone or email');
    const {contact, created} = await mutate((db) => upsertContact(db, input));
    if (created) await emit('contact.created', contact);
    return send(res, created ? 201 : 200, {data: contact});
  }
  return crud(req, res, 'contacts', shapes.contact, args);
}
