import {describe, expect, it} from 'vitest';
import {quoteHeading, quoteHtml} from '../lib/render.js';

const settings = {businessName: 'עסק', businessNumber: '123', phone: '050', address: 'כתובת', email: 'a@b.co'};

describe('quoteHtml', () => {
  it('opens the title with the document type, as Tik-Tok prints it', () => {
    expect(quoteHeading('איתור נזילה')).toBe('הצעת מחיר איתור נזילה');
    expect(quoteHeading('הצעת מחיר לבדיקה')).toBe('הצעת מחיר לבדיקה');
    expect(quoteHeading('')).toBe('הצעת מחיר');
  });

  it('prints sections in their saved order with their own titles', async () => {
    const html = await quoteHtml(
      {
        title: 'בדיקה',
        items: [{description: 'שירות', details: '', qty: 1, price: 100}],
        notes: 'הערה',
        terms: '<b>מודגש</b>',
        sections: [
          {id: 'terms', kind: 'terms', title: 'תנאים'},
          {id: 'items', kind: 'items', title: ''},
          {id: 's1', kind: 'text', title: 'אחריות', body: 'שנה'},
        ],
      },
      settings,
    );
    const at = (text) => html.indexOf(text);
    expect(at('<h3>תנאים</h3>')).toBeGreaterThan(0);
    expect(at('<h3>תנאים</h3>')).toBeLessThan(at('<table>'));
    expect(at('<table>')).toBeLessThan(at('<h3>אחריות</h3>'));
    expect(html).toContain('<b>מודגש</b>');
    expect(html).not.toContain('הערה');
    expect(html).not.toContain('1. שירות');
    expect(html).not.toContain('המחיר ללא מע');
    expect(html).toContain('מספר עוסק מורשה: 123');
  });
});
