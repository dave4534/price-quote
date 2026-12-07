import {describe, expect, it} from 'vitest';
import {fail, pick, shapes} from '../lib/schema.js';

describe('pick', () => {
  it('keeps only listed fields and drops the rest', () => {
    const out = pick(shapes.contact, {name: 'Dana', isAdmin: true});
    expect(Object.keys(out).sort()).toEqual(['address', 'email', 'name', 'notes', 'phone', 'type']);
    expect(out).not.toHaveProperty('isAdmin');
  });

  it('fills every field with a clean default in full mode', () => {
    expect(pick(shapes.contact, {})).toEqual({name: '', type: 'private', phone: '', email: '', address: '', notes: ''});
  });

  it('partial mode returns only the keys that were sent', () => {
    expect(pick(shapes.contact, {phone: '050'}, {partial: true})).toEqual({phone: '050'});
    expect(pick(shapes.contact, {phone: undefined}, {partial: true})).toEqual({phone: ''});
  });

  it('treats non-object input as empty', () => {
    expect(pick(shapes.contact, null).name).toBe('');
    expect(pick(shapes.contact, 'text').name).toBe('');
  });
});

describe('cleaners', () => {
  it('truncates strings to their max length', () => {
    expect(pick(shapes.contact, {name: 'x'.repeat(500)}).name).toHaveLength(200);
    expect(pick(shapes.contact, {name: 42}).name).toBe('42');
  });

  it('falls back when a value is not one of the allowed options', () => {
    expect(pick(shapes.contact, {type: 'business'}).type).toBe('business');
    expect(pick(shapes.contact, {type: 'admin'}).type).toBe('private');
    expect(pick(shapes.quote, {vatMode: 'weird', discountType: 'x', status: 'hacked'})).toMatchObject({
      vatMode: 'none',
      discountType: 'amount',
      status: 'draft',
    });
  });

  it('clamps numbers to 0 and above, bad numbers to 0', () => {
    const [a, b, c] = pick(shapes.quote, {items: [{qty: -3, price: '12.5'}, {qty: 'abc', price: Infinity}, {qty: 1e20}]}).items;
    expect([a.qty, a.price]).toEqual([0, 12.5]);
    expect([b.qty, b.price]).toEqual([0, 0]);
    expect(c.qty).toBe(1e10);
  });

  it('defaults vatRate to 18 and caps it at 100', () => {
    expect(pick(shapes.quote, {}).vatRate).toBe(18);
    expect(pick(shapes.quote, {vatRate: ''}).vatRate).toBe(18);
    expect(pick(shapes.quote, {vatRate: 0}).vatRate).toBe(0);
    expect(pick(shapes.quote, {vatRate: 250}).vatRate).toBe(100);
  });

  it('accepts only YYYY-MM-DD dates and HH:MM times', () => {
    expect(pick(shapes.quote, {date: '2026-12-05', expiry: '05/12/2026', arrivalTime: '09:30'})).toMatchObject({
      date: '2026-12-05',
      expiry: '',
      arrivalTime: '09:30',
    });
    expect(pick(shapes.quote, {arrivalTime: '9:30'}).arrivalTime).toBe('');
  });

  it('accepts only safe ids', () => {
    expect(pick(shapes.quote, {contactId: 'abc-123_X'}).contactId).toBe('abc-123_X');
    expect(pick(shapes.quote, {contactId: '../etc/passwd'}).contactId).toBe('');
    expect(pick(shapes.quote, {contactId: 'a'.repeat(81)}).contactId).toBe('');
    expect(pick(shapes.quote, {contactId: 7}).contactId).toBe('');
  });

  it('keeps only valid ids in id lists and limits their count', () => {
    expect(pick(shapes.quote, {imageIds: ['a', 'bad id', 'b', 'c', 'd']}).imageIds).toEqual(['a', 'b', 'c', 'd']);
    expect(pick(shapes.quote, {imageIds: Array.from({length: 60}, (_, i) => `img${i}`)}).imageIds).toHaveLength(50);
    expect(pick(shapes.quote, {imageIds: 'a'}).imageIds).toEqual([]);
  });

  it('keeps sections with a known kind, a safe id and bounded text', () => {
    const {sections} = pick(shapes.template, {
      sections: [
        {id: 'notes', kind: 'notes', title: 'הערות'},
        {id: 'x y', kind: 'weird', title: 'א'.repeat(300), body: 'b', extra: 1},
      ],
    });
    expect(sections).toEqual([
      {id: 'notes', kind: 'notes', title: 'הערות', body: ''},
      {id: '', kind: 'text', title: 'א'.repeat(200), body: 'b'},
    ]);
  });

  it('accepts only http(s) urls without quotes or spaces', () => {
    expect(pick(shapes.card, {website: 'https://example.com/a'}).website).toBe('https://example.com/a');
    expect(pick(shapes.card, {website: 'javascript:alert(1)'}).website).toBe('');
    expect(pick(shapes.card, {website: 'https://x.com/"onload="'}).website).toBe('');
    expect(pick(shapes.card, {website: `https://x.com/${'a'.repeat(600)}`}).website).toHaveLength(500);
  });

  it('webhooks must be https', () => {
    expect(pick(shapes.settings, {webhookUrl: 'http://example.com'}).webhookUrl).toBe('');
    expect(pick(shapes.settings, {webhookUrl: 'https://example.com/hook'}).webhookUrl).toBe('https://example.com/hook');
  });

  it('limits list length and cleans each item', () => {
    const out = pick(shapes.quote, {items: Array.from({length: 150}, () => ({description: 'x', evil: 1}))});
    expect(out.items).toHaveLength(100);
    expect(out.items[0]).toEqual({description: 'x', details: '', qty: 0, price: 0});
  });

  it('requireSignature defaults to true', () => {
    expect(pick(shapes.quote, {}).requireSignature).toBe(true);
    expect(pick(shapes.quote, {requireSignature: 'false'}).requireSignature).toBe(false);
    expect(pick(shapes.quote, {requireSignature: 'true'}).requireSignature).toBe(true);
  });

  it('cleans colors and card slugs', () => {
    expect(pick(shapes.card, {color: 'red'}).color).toBe('#0b1636');
    expect(pick(shapes.card, {color: '#AABBCC'}).color).toBe('#AABBCC');
    expect(pick(shapes.card, {slug: '  My Card!! 2 '}).slug).toBe('my-card-2');
  });
});

describe('fail', () => {
  it('makes an error carrying an HTTP status', () => {
    const error = fail(409, 'Conflict');
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({status: 409, message: 'Conflict'});
  });
});
