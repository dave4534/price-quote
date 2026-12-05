// What the API sends back for stored records.
import {totals} from '../shared/model.js';
import {publicBase} from './http.js';

// Decision runs are heavy and internal: list views carry only counts; /runs returns them.
export const quoteView = (req, {runs = [], ...quote}) => ({
  ...quote,
  totals: totals(quote),
  url: `${publicBase(req)}/q/${quote.token}`,
  runCount: runs.length,
  openFlags: runs.flatMap((r) => r.flags).filter((f) => f.status === 'open').length,
});

export const documentView = (req, doc) => {
  const {passwordHash, ...rest} = doc;
  return {...rest, hasPassword: Boolean(passwordHash), url: `${publicBase(req)}/d/${doc.token}`};
};

export const settingsView = (settings) => ({pdfColor: '#1f0303', pdfAccent: '#1a6bff', vatRate: 18, nextQuoteNumber: 1001, ...settings});

export const publicSettings = (s) => ({businessName: s.businessName || '', phone: s.phone || ''});
