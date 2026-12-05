// The one way route modules read and write business records. Every operation takes a
// context ({orgId}) first; the links customers open (publicLinks) return the context of
// the business they belong to. Sign-in data (users, sessions) is not here yet:
// lib/accounts.js keeps it in lib/store.js.
//
// STORE=pg selects Postgres (lib/data/pg.js); anything else keeps the JSON store.
import {DEFAULT_ORG_ID} from './rules.js';

const store = process.env.STORE === 'pg' ? await import('./pg.js') : await import('./json.js');

export {DEFAULT_ORG_ID};

/** The business a signed-in request acts for. One business for now. */
export const contextOf = (_req) => ({orgId: DEFAULT_ORG_ID});

export const {settings, templates, contacts, cards, documents, quotes, runs, files, publicLinks} = store;
