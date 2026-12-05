// What the API sends back for stored records.
import {totals} from '../shared/model.js';
import {publicBase} from './http.js';

// Quotes come from the data module with run counts (runCount, openFlags) and without the runs.
export const quoteView = (req, quote) => ({...quote, totals: totals(quote), url: `${publicBase(req)}/q/${quote.token}`});

export const documentView = (req, doc) => {
  const {passwordHash, ...rest} = doc;
  return {...rest, hasPassword: Boolean(passwordHash), url: `${publicBase(req)}/d/${doc.token}`};
};

export const settingsView = (settings) => ({pdfColor: '#1f0303', pdfAccent: '#1a6bff', vatRate: 18, nextQuoteNumber: 1001, ...settings});

export const publicSettings = (s) => ({businessName: s.businessName || '', phone: s.phone || ''});
