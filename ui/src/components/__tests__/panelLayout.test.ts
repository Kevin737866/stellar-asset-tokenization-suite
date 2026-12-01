/**
 * Regression tests for the compact mobile panel layout (issue #436):
 * density selection at the breakpoint and the compact value formatting used
 * by the ownership and dividend summary cards.
 *
 * The rendered class names are a direct binding to these rules; the rules
 * themselves (which density applies, how a value is abbreviated, and that
 * invalid data never renders as NaN) are covered here.
 */
import {
  COMPACT_LAYOUT_MAX_WIDTH_PX,
  COMPACT_LAYOUT_QUERY,
  formatCompactAmount,
  formatCompactCurrency,
  getPanelDensity,
} from '../panelLayout';

describe('getPanelDensity', () => {
  it('switches to the compact layout at the inclusive mobile breakpoint', () => {
    expect(COMPACT_LAYOUT_MAX_WIDTH_PX).toBe(640);
    expect(getPanelDensity(COMPACT_LAYOUT_MAX_WIDTH_PX)).toBe('compact');
    expect(getPanelDensity(COMPACT_LAYOUT_MAX_WIDTH_PX - 1)).toBe('compact');
    expect(getPanelDensity(COMPACT_LAYOUT_MAX_WIDTH_PX + 1)).toBe('comfortable');
  });

  it('uses compact density for ordinary phone widths', () => {
    expect(getPanelDensity(320)).toBe('compact');
    expect(getPanelDensity(375)).toBe('compact');
    expect(getPanelDensity(414)).toBe('compact');
  });

  it('uses comfortable density for tablet and desktop widths', () => {
    expect(getPanelDensity(768)).toBe('comfortable');
    expect(getPanelDensity(1440)).toBe('comfortable');
  });

  it('falls back to the comfortable layout for invalid widths', () => {
    expect(getPanelDensity(0)).toBe('comfortable');
    expect(getPanelDensity(-320)).toBe('comfortable');
    expect(getPanelDensity(NaN)).toBe('comfortable');
    expect(getPanelDensity(Infinity)).toBe('comfortable');
    expect(getPanelDensity(undefined)).toBe('comfortable');
    expect(getPanelDensity(null)).toBe('comfortable');
    expect(getPanelDensity('640')).toBe('comfortable');
  });

  it('exposes a matchMedia query that agrees with the breakpoint', () => {
    expect(COMPACT_LAYOUT_QUERY).toBe('(max-width: 640px)');
  });
});

describe('formatCompactAmount', () => {
  it('keeps small values readable', () => {
    expect(formatCompactAmount(0)).toBe('0');
    expect(formatCompactAmount(42)).toBe('42');
    expect(formatCompactAmount(999)).toBe('999');
    expect(formatCompactAmount(999.5)).toBe('999.5');
    expect(formatCompactAmount(2_500)).toBe('2.5K');
  });

  it('abbreviates thousands, millions and billions', () => {
    expect(formatCompactAmount(1_000)).toBe('1.0K');
    expect(formatCompactAmount(1_234)).toBe('1.2K');
    expect(formatCompactAmount(12_345)).toBe('12.3K');
    expect(formatCompactAmount(123_456)).toBe('123K');
    expect(formatCompactAmount(1_234_567)).toBe('1.2M');
    expect(formatCompactAmount(1_234_567_890)).toBe('1.2B');
  });

  it('promotes to the next unit instead of printing 1000K', () => {
    expect(formatCompactAmount(999_999)).toBe('1.0M');
    expect(formatCompactAmount(999_999_999)).toBe('1.0B');
  });

  it('preserves the sign of negative values', () => {
    expect(formatCompactAmount(-1_234)).toBe('-1.2K');
    expect(formatCompactAmount(-5)).toBe('-5');
  });

  it('accepts numeric strings and rejects invalid input with an em dash', () => {
    expect(formatCompactAmount('1234')).toBe('1.2K');
    expect(formatCompactAmount(' 250 ')).toBe('250');
    expect(formatCompactAmount('abc')).toBe('—');
    expect(formatCompactAmount('')).toBe('—');
    expect(formatCompactAmount(NaN)).toBe('—');
    expect(formatCompactAmount(Infinity)).toBe('—');
    expect(formatCompactAmount(null)).toBe('—');
    expect(formatCompactAmount(undefined)).toBe('—');
    expect(formatCompactAmount({})).toBe('—');
  });
});

describe('formatCompactCurrency', () => {
  it('prefixes the abbreviated amount with the currency symbol', () => {
    expect(formatCompactCurrency(0)).toBe('$0');
    expect(formatCompactCurrency(1_234.5)).toBe('$1.2K');
    expect(formatCompactCurrency(2_500_000)).toBe('$2.5M');
  });

  it('supports a custom symbol', () => {
    expect(formatCompactCurrency(1_500, '€')).toBe('€1.5K');
  });

  it('never renders a currency symbol in front of the invalid placeholder', () => {
    expect(formatCompactCurrency('not-a-number')).toBe('—');
    expect(formatCompactCurrency(undefined)).toBe('—');
  });
});
