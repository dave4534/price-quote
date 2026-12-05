// The one way route modules read and write business records. Every operation takes a
// context ({orgId}) first so that records can later be kept per business (tenant).
// Sign-in data (users, sessions) is not here: lib/accounts.js keeps it in lib/store.js.
import * as json from './json.js';

export const DEFAULT_ORG_ID = 'org_1';

/** The business a signed-in request acts for. One business for now. */
export const contextOf = (_req) => ({orgId: DEFAULT_ORG_ID});

export const {settings, templates, contacts, cards, documents, quotes, runs, files, publicLinks} = json;
