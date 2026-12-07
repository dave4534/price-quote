import {describe, expect, it} from 'vitest';
import {quoteSections, sectionText} from '../shared/model.js';
import {fromEditorHtml, isRich, richLength, richToHtml, sanitizeRich} from '../shared/richtext.js';

describe('rich text', () => {
  it('keeps plain text plain, escaped, with its spaces and line breaks', () => {
    const text = 'שורה  אחת\n  1.<מחיר> & עוד';
    expect(isRich(text)).toBe(false);
    expect(richToHtml(text)).toBe('שורה  אחת\n  1.&lt;מחיר&gt; &amp; עוד');
  });

  it('links web addresses in plain text', () => {
    expect(richToHtml('ראו https://example.com/a')).toContain('<a href="https://example.com/a"');
  });

  it('keeps only the allowed tags and strips their attributes', () => {
    expect(sanitizeRich('<b onclick="x">a</b><script>alert(1)</script><ul><li style="c">b</li></ul>')).toBe(
      '<b>a</b>alert(1)<ul><li>b</li></ul>',
    );
    expect(sanitizeRich('<img src=x onerror=alert(1)>t')).toBe('t');
  });

  it('allows only web, mail and phone links', () => {
    expect(sanitizeRich('<a href="https://x.co/?a=1&amp;b=2">x</a>')).toBe(
      '<a href="https://x.co/?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(sanitizeRich('<a href="javascript:alert(1)">x</a>')).toBe('<a>x</a>');
    expect(sanitizeRich("<a href='tel:0501234567'>x</a>")).toContain('href="tel:0501234567"');
  });

  it('keeps entities and escapes stray ampersands', () => {
    expect(sanitizeRich('<b>a&nbsp;b & c &lt;</b>')).toBe('<b>a&nbsp;b &amp; c &lt;</b>');
  });

  it('stores plain text from the editor when nothing is formatted', () => {
    expect(fromEditorHtml('a&nbsp;b', 'a b')).toBe('a b');
    expect(fromEditorHtml('<b>a</b>', 'a')).toBe('<b>a</b>');
  });

  it('counts visible characters', () => {
    expect(richLength('<b>abc</b>&nbsp;')).toBe(4);
    expect(richLength('abc')).toBe(3);
  });
});

describe('quoteSections', () => {
  it('gives older quotes the order they always printed in', () => {
    expect(quoteSections({notes: 'a'}).map((s) => s.kind)).toEqual(['items', 'notes', 'terms', 'images']);
    expect(quoteSections({paymentTerms: 'x', about: 'y'}).map((s) => s.kind)).toEqual([
      'items',
      'notes',
      'terms',
      'paymentTerms',
      'about',
      'images',
    ]);
  });

  it('keeps a saved order, drops repeated built-in parts and always has items', () => {
    const sections = [
      {id: 'terms', kind: 'terms', title: 'תנאים'},
      {id: 's1', kind: 'text', title: 'אחריות', body: 'שנה'},
      {id: 'terms2', kind: 'terms', title: 'שוב'},
    ];
    const result = quoteSections({sections});
    expect(result.map((s) => s.id)).toEqual(['items', 'terms', 's1']);
    expect(sectionText({terms: 'T'}, result[1])).toBe('T');
    expect(sectionText({}, result[2])).toBe('שנה');
  });
});
