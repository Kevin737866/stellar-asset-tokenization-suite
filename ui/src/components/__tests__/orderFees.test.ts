/**
 * Regression tests for the secondary-market order estimate (issue #438):
 * estimated fees, gross value and net proceeds / total cost shown before
 * order submission.
 *
 * Covers success cases for both sides, missing and malformed fee estimates,
 * invalid and boundary inputs, fee-currency mismatch, rounding direction and
 * input immutability. The component-level wiring (the estimate is rendered
 * above the submit button) is a straight binding to this module.
 */
import {
  buildOrderCostPreview,
  OrderCostPreviewInput,
  QUOTE_CURRENCY,
  QUOTE_CURRENCY_DECIMALS,
  TradingFeeEstimate,
} from '../orderFees';

function fee(overrides: Partial<TradingFeeEstimate> = {}): TradingFeeEstimate {
  return {
    baseFee: '100',
    tradingFee: '0',
    totalFee: '100',
    feeCurrency: 'XLM',
    ...overrides,
  };
}

function input(overrides: Partial<OrderCostPreviewInput> = {}): OrderCostPreviewInput {
  return { side: 'sell', price: '2.5', amount: '100', fee: fee(), ...overrides };
}

describe('buildOrderCostPreview — quote currency and precision', () => {
  it('uses the market quote currency and its precision', () => {
    expect(QUOTE_CURRENCY).toBe('USDC');
    expect(QUOTE_CURRENCY_DECIMALS).toBe(6);
  });
});

describe('buildOrderCostPreview — success cases', () => {
  it('computes gross value and net proceeds for a sell order', () => {
    const preview = buildOrderCostPreview(input({ side: 'sell' }));

    expect(preview).not.toBeNull();
    expect(preview).toMatchObject({
      side: 'sell',
      grossValue: '250.000000',
      quoteCurrency: QUOTE_CURRENCY,
      feeAvailable: true,
      baseFee: '100',
      tradingFee: '0',
      totalFee: '100',
      feeCurrency: 'XLM',
      feeInQuoteCurrency: false,
      netProceeds: '250.000000',
      totalCost: null,
    });
    expect(preview!.note).toMatch(/charged in XLM/);
  });

  it('computes gross value and total cost for a buy order', () => {
    const preview = buildOrderCostPreview(input({ side: 'buy' }));

    expect(preview).toMatchObject({
      side: 'buy',
      grossValue: '250.000000',
      totalCost: '250.000000',
      netProceeds: null,
    });
  });

  it('deducts a trading fee quoted in the quote currency from sell proceeds', () => {
    const preview = buildOrderCostPreview(
      input({ side: 'sell', fee: fee({ tradingFee: '1.25', totalFee: '101.25', feeCurrency: 'USDC' }) })
    );

    expect(preview).toMatchObject({
      feeInQuoteCurrency: true,
      grossValue: '250.000000',
      netProceeds: '248.750000',
      totalCost: null,
    });
    expect(preview!.note).toMatch(/After the 1.25 USDC trading fee/);
  });

  it('adds a trading fee quoted in the quote currency to a buy order cost', () => {
    const preview = buildOrderCostPreview(
      input({ side: 'buy', fee: fee({ tradingFee: '1.25', totalFee: '101.25', feeCurrency: 'USDC' }) })
    );

    expect(preview).toMatchObject({
      feeInQuoteCurrency: true,
      grossValue: '250.000000',
      totalCost: '251.250000',
      netProceeds: null,
    });
    expect(preview!.note).toMatch(/Includes the 1.25 USDC trading fee/);
  });

  it('treats the fee currency case-insensitively', () => {
    const preview = buildOrderCostPreview(
      input({ side: 'sell', fee: fee({ tradingFee: '2.5', feeCurrency: 'usdc' }) })
    );

    expect(preview!.feeInQuoteCurrency).toBe(true);
    expect(preview!.netProceeds).toBe('247.500000');
  });

  it('trims whitespace around numeric inputs like the form does', () => {
    const preview = buildOrderCostPreview(input({ price: ' 2.5 ', amount: ' 100 ' }));
    expect(preview!.grossValue).toBe('250.000000');
  });

  it('accepts exponent notation, which the order form also accepts', () => {
    const preview = buildOrderCostPreview(input({ price: '1e2', amount: '2' }));
    expect(preview!.grossValue).toBe('200.000000');
  });
});

describe('buildOrderCostPreview — missing or malformed fee estimates', () => {
  it('still reports the gross value when the fee estimate is absent', () => {
    const preview = buildOrderCostPreview(input({ fee: null }));

    expect(preview).toMatchObject({
      grossValue: '250.000000',
      feeAvailable: false,
      baseFee: null,
      tradingFee: null,
      totalFee: null,
      feeCurrency: null,
      netProceeds: null,
      totalCost: null,
    });
    expect(preview!.note).toMatch(/Fee estimate unavailable/);
  });

  it.each([
    ['a negative trading fee', fee({ tradingFee: '-1' })],
    ['a non-numeric base fee', fee({ baseFee: 'not-a-number' })],
    ['an empty total fee', fee({ totalFee: '  ' })],
    ['a missing fee currency', fee({ feeCurrency: '' })],
    ['an infinite trading fee', fee({ tradingFee: 'Infinity' })],
  ])('marks fees unavailable for %s', (_label, badFee) => {
    const preview = buildOrderCostPreview(input({ fee: badFee }));

    expect(preview).toMatchObject({
      grossValue: '250.000000',
      feeAvailable: false,
      netProceeds: null,
      totalCost: null,
    });
  });

  it('accepts a zero trading fee (nothing to deduct)', () => {
    const preview = buildOrderCostPreview(input({ fee: fee({ tradingFee: '0', totalFee: '100' }) }));
    expect(preview!.feeAvailable).toBe(true);
    expect(preview!.netProceeds).toBe('250.000000');
  });
});

describe('buildOrderCostPreview — invalid input returns no preview', () => {
  it('returns null for a missing preview input', () => {
    expect(buildOrderCostPreview(null)).toBeNull();
    expect(buildOrderCostPreview(undefined)).toBeNull();
  });

  it('returns null for an unsupported order side', () => {
    expect(buildOrderCostPreview(input({ side: 'hold' as any }))).toBeNull();
  });

  it.each(['', '   ', '0', '-1', '-0.5', 'abc', 'NaN', 'Infinity'])(
    'returns null when the price is %p',
    (price) => {
      expect(buildOrderCostPreview(input({ price }))).toBeNull();
    }
  );

  it.each(['', '   ', '0', '-1', 'abc', 'NaN', 'Infinity'])(
    'returns null when the amount is %p',
    (amount) => {
      expect(buildOrderCostPreview(input({ amount }))).toBeNull();
    }
  );
});

describe('buildOrderCostPreview — boundary cases and rounding', () => {
  it('rounds the gross value down to the quote currency precision', () => {
    const preview = buildOrderCostPreview(input({ price: '0.0000015', amount: '1' }));
    expect(preview!.grossValue).toBe('0.000001');
  });

  it('rounds a gross value below one quote unit down to zero', () => {
    const preview = buildOrderCostPreview(input({ price: '0.0000001', amount: '1' }));
    expect(preview!.grossValue).toBe('0.000000');
  });

  it('rounds a buy total cost up so the cost is never understated', () => {
    const preview = buildOrderCostPreview(
      input({
        side: 'buy',
        price: '0.0000001',
        amount: '1',
        fee: fee({ tradingFee: '0.0000009', feeCurrency: 'USDC' }),
      })
    );

    expect(preview!.grossValue).toBe('0.000000');
    expect(preview!.totalCost).toBe('0.000001');
  });

  it('returns zero net proceeds when the trading fee equals the gross value', () => {
    const preview = buildOrderCostPreview(
      input({ side: 'sell', price: '1', amount: '10', fee: fee({ tradingFee: '10', feeCurrency: 'USDC' }) })
    );

    expect(preview!.netProceeds).toBe('0.000000');
    expect(preview!.grossValue).toBe('10.000000');
  });

  it('reports net proceeds as unavailable when fees exceed the gross value', () => {
    const preview = buildOrderCostPreview(
      input({ side: 'sell', price: '1', amount: '10', fee: fee({ tradingFee: '10.5', feeCurrency: 'USDC' }) })
    );

    expect(preview!.feeAvailable).toBe(true);
    expect(preview!.netProceeds).toBeNull();
    expect(preview!.note).toMatch(/exceeds the gross order value/);
  });
});

describe('buildOrderCostPreview — immutability', () => {
  it('does not mutate its input or the fee estimate', () => {
    const feeInput = Object.freeze(fee({ tradingFee: '1.25', feeCurrency: 'USDC' }));
    const previewInput = Object.freeze({
      side: 'sell' as const,
      price: '2.5',
      amount: '100',
      fee: feeInput,
    });

    const preview = buildOrderCostPreview(previewInput);

    expect(preview).not.toBeNull();
    expect(previewInput).toEqual({
      side: 'sell',
      price: '2.5',
      amount: '100',
      fee: { baseFee: '100', tradingFee: '1.25', totalFee: '100', feeCurrency: 'USDC' },
    });
    expect(feeInput.tradingFee).toBe('1.25');
  });
});
