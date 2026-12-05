// Small helpers for records kept in the store: timestamps, lookup and creation.
import {randomUUID} from 'node:crypto';
import {fail} from './schema.js';

export const now = () => new Date().toISOString();
export const today = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'Asia/Jerusalem'}).format(new Date());

export const find = (db, collection, id) => {
  const record = db[collection].find((entry) => entry.id === id);
  if (!record) throw fail(404, 'Not found');
  return record;
};

export const record = (data) => ({id: randomUUID(), createdAt: now(), updatedAt: now(), ...data});
