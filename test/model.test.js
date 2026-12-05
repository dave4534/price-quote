import {describe, expect, it} from 'vitest';
import {totals} from '../shared/model.js';

const items = [
  {qty: 2, price: 100},
  {qty: 1, price: 50},
];

describe('totals', () => {
  it('adds nothing for vatMode none', () => {
    expect(totals({items, vatMode: 'none'})).toEqual({subtotal: 250, discount: 0, net: 250, vat: 0, vatRate: 18, total: 250});
  });

  it('adds VAT on top for vatMode add', () => {
    expect(totals({items, vatMode: 'add'})).toEqual({subtotal: 250, discount: 0, net: 250, vat: 45, vatRate: 18, total: 295});
  });

  it('extracts VAT from the price for vatMode included, total unchanged', () => {
    const result = totals({items: [{qty: 1, price: 118}], vatMode: 'included'});
    expect(result).toMatchObject({net: 118, vat: 18, total: 118});
  });

  it('defaults the VAT rate to 18 when missing', () => {
    expect(totals({items: [{qty: 1, price: 100}], vatMode: 'add'}).vatRate).toBe(18);
  });

  it('uses a custom VAT rate', () => {
    expect(totals({items: [{qty: 1, price: 100}], vatMode: 'add', vatRate: 17})).toMatchObject({vat: 17, total: 117});
  });

  it('applies a percent discount before VAT', () => {
    expect(totals({items, discountType: 'percent', discount: 10, vatMode: 'add'})).toEqual({
      subtotal: 250,
      discount: 25,
      net: 225,
      vat: 40.5,
      vatRate: 18,
      total: 265.5,
    });
  });

  it('applies an amount discount', () => {
    expect(totals({items, discountType: 'amount', discount: 30})).toMatchObject({discount: 30, net: 220, total: 220});
  });

  it('caps a discount at the subtotal', () => {
    expect(totals({items, discountType: 'amount', discount: 1000, vatMode: 'add'})).toMatchObject({
      discount: 250,
      net: 0,
      vat: 0,
      total: 0,
    });
    expect(totals({items, discountType: 'percent', discount: 150})).toMatchObject({discount: 250, net: 0});
  });

  it('ignores a negative discount', () => {
    expect(totals({items, discount: -50})).toMatchObject({discount: 0, net: 250});
  });

  it('rounds to agorot (2 decimals)', () => {
    // 3 x 33.333 = 99.999 -> 100; 18% of 100 = 18
    expect(totals({items: [{qty: 3, price: 33.333}], vatMode: 'add'})).toMatchObject({subtotal: 100, vat: 18, total: 118});
    // 1.005 must round half up, not down to 1.00 from float error
    expect(totals({items: [{qty: 1, price: 1.005}]}).subtotal).toBe(1.01);
    // included VAT on 100: 100 - 100/1.18 = 15.2542... -> 15.25
    expect(totals({items: [{qty: 1, price: 100}], vatMode: 'included'}).vat).toBe(15.25);
  });

  it('treats bad numbers and missing items as zero', () => {
    expect(totals({})).toEqual({subtotal: 0, discount: 0, net: 0, vat: 0, vatRate: 18, total: 0});
    expect(
      totals({
        items: [
          {qty: 'abc', price: 10},
          {qty: 2, price: '5'},
        ],
      }).subtotal,
    ).toBe(10);
  });
});
