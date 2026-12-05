import {randomToken} from '../auth.js';
import {fail, shapes} from '../schema.js';
import {crud} from './crud.js';

function prepareCard(db, card) {
  card.slug ||= `card-${randomToken(5).toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  if (db.cards.some((c) => c.id !== card.id && c.slug === card.slug)) throw fail(409, 'This card address is already taken');
  card.stats ||= {views: 0, call: 0, whatsapp: 0, save: 0, email: 0, website: 0};
  if (card.isPrimary) for (const other of db.cards) if (other.id !== card.id) other.isPrimary = false;
}

export const cards = (req, res, args) => crud(req, res, 'cards', shapes.card, args, {prepare: prepareCard});
