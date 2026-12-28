/**
 * Regression tests for transaction type and date-range filters (issue #430).
 * Covers success, boundary dates, invalid input and immutability of input.
 */
import {
  filterTransactionsByTypeAndDate,
  parseFilterDate,
  validateDateRange,
} from '../transactionFilters';

interface Tx {
  id: string;
  type: string;
  date: Date | string | number;
}

const TRANSACTIONS: Tx[] = [
  { id: '1', type: 'transfer', date: new Date(2026, 0, 1, 9, 0, 0) },
  { id: '2', type: 'mint', date: new Date(2026, 0, 10, 12, 0, 0) },
  { id: '3', type: 'transfer', date: new Date(2026, 0, 20, 23, 59, 59, 999) },
  { id: '4', type: 'dividend', date: new Date(2026, 1, 1, 0, 0, 0) },
  { id: '5', type: 'trade', date: '2026-02-15T10:00:00' },
];

describe('parseFilterDate', () => {
  it('parses YYYY-MM-DD as local midnight', () => {
    const date = parseFilterDate('2026-01-10');
    expect(date).not.toBeNull();
    expect(date!.getFullYear()).toBe(2026);
    expect(date!.getMonth()).toBe(0);
    expect(date!.getDate()).toBe(10);
    expect(date!.getHours()).toBe(0);
  });

  it('returns null for empty or invalid input', () => {
    expect(parseFilterDate('')).toBeNull();
    expect(parseFilterDate(undefined)).toBeNull();
    expect(parseFilterDate('not-a-date')).toBeNull();
    expect(parseFilterDate('2026-02-31')).toBeNull();
    expect(parseFilterDate('2026-13-01')).toBeNull();
  });
});

describe('validateDateRange', () => {
  it('accepts an empty range and a valid range', () => {
    expect(validateDateRange('', '')).toBeNull();
    expect(validateDateRange(undefined, undefined)).toBeNull();
    expect(validateDateRange('2026-01-01', '2026-01-31')).toBeNull();
    expect(validateDateRange('2026-01-01', '2026-01-01')).toBeNull();
  });

  it('rejects a start date after the end date (boundary)', () => {
    expect(validateDateRange('2026-01-02', '2026-01-01')).toContain('on or before');
  });

  it('rejects invalid start or end dates', () => {
    expect(validateDateRange('bad', '2026-01-01')).toContain('Start date');
    expect(validateDateRange('2026-01-01', 'bad')).toContain('End date');
  });
});

describe('filterTransactionsByTypeAndDate', () => {
  it('returns all transactions when type is all and no dates are set', () => {
    expect(filterTransactionsByTypeAndDate(TRANSACTIONS, { type: 'all' }).map((t) => t.id)).toEqual([
      '1', '2', '3', '4', '5',
    ]);
    expect(filterTransactionsByTypeAndDate(TRANSACTIONS).map((t) => t.id)).toEqual([
      '1', '2', '3', '4', '5',
    ]);
  });

  it('filters by a single transaction type', () => {
    expect(
      filterTransactionsByTypeAndDate(TRANSACTIONS, { type: 'transfer' }).map((t) => t.id)
    ).toEqual(['1', '3']);
    expect(filterTransactionsByTypeAndDate(TRANSACTIONS, { type: 'burn' })).toEqual([]);
  });

  it('treats dateFrom and dateTo as inclusive', () => {
    expect(
      filterTransactionsByTypeAndDate(TRANSACTIONS, {
        dateFrom: '2026-01-10',
        dateTo: '2026-01-20',
      }).map((t) => t.id)
    ).toEqual(['2', '3']);
  });

  it('includes a transaction at the start-of-day boundary', () => {
    const txs: Tx[] = [{ id: 'a', type: 'transfer', date: new Date(2026, 5, 1, 0, 0, 0, 0) }];
    expect(
      filterTransactionsByTypeAndDate(txs, { dateFrom: '2026-06-01', dateTo: '2026-06-01' }).map(
        (t) => t.id
      )
    ).toEqual(['a']);
  });

  it('includes a transaction at the end-of-day boundary', () => {
    const txs: Tx[] = [{ id: 'b', type: 'transfer', date: new Date(2026, 5, 1, 23, 59, 59, 999) }];
    expect(
      filterTransactionsByTypeAndDate(txs, { dateFrom: '2026-06-01', dateTo: '2026-06-01' }).map(
        (t) => t.id
      )
    ).toEqual(['b']);
  });

  it('excludes transactions just outside the range', () => {
    const txs: Tx[] = [
      { id: 'before', type: 'transfer', date: new Date(2026, 4, 31, 23, 59, 59, 999) },
      { id: 'after', type: 'transfer', date: new Date(2026, 5, 2, 0, 0, 0, 0) },
    ];
    expect(
      filterTransactionsByTypeAndDate(txs, { dateFrom: '2026-06-01', dateTo: '2026-06-01' })
    ).toEqual([]);
  });

  it('supports open-ended ranges (only dateFrom or only dateTo)', () => {
    expect(
      filterTransactionsByTypeAndDate(TRANSACTIONS, { dateFrom: '2026-02-01' }).map((t) => t.id)
    ).toEqual(['4', '5']);
    expect(
      filterTransactionsByTypeAndDate(TRANSACTIONS, { dateTo: '2026-01-01' }).map((t) => t.id)
    ).toEqual(['1']);
  });

  it('combines type and date filters', () => {
    expect(
      filterTransactionsByTypeAndDate(TRANSACTIONS, {
        type: 'transfer',
        dateFrom: '2026-01-15',
        dateTo: '2026-01-31',
      }).map((t) => t.id)
    ).toEqual(['3']);
  });

  it('throws for invalid or reversed dates instead of returning wrong rows', () => {
    expect(() => filterTransactionsByTypeAndDate(TRANSACTIONS, { dateFrom: 'bad' })).toThrow();
    expect(() =>
      filterTransactionsByTypeAndDate(TRANSACTIONS, {
        dateFrom: '2026-02-01',
        dateTo: '2026-01-01',
      })
    ).toThrow(/on or before/);
  });

  it('does not mutate the input array or items', () => {
    const snapshot = TRANSACTIONS.map((t) => ({ ...t }));
    filterTransactionsByTypeAndDate(TRANSACTIONS, {
      type: 'transfer',
      dateFrom: '2026-01-01',
      dateTo: '2026-01-10',
    });
    expect(TRANSACTIONS).toEqual(snapshot);
  });
});
