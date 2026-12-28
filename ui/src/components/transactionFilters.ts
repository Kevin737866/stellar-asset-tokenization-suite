/**
 * Transaction type and date-range filters for the transaction history.
 *
 * Drips Wave issue
 * [#430](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/430)
 * — `feat(ui-dashboard): Add filters for transaction type and date range`.
 *
 * This module is framework-free so the filter rules can be unit-tested with
 * the plain Node Jest setup. `TransactionHistory.tsx` uses these functions
 * for its Type and date-range controls.
 *
 * ## Input semantics
 *
 * - `type`: one of the transaction type values, or `'all'` (default) to keep
 *   every type.
 * - `dateFrom` / `dateTo`: calendar dates (`YYYY-MM-DD`) as produced by
 *   `<input type="date">`. Both bounds are inclusive. `dateTo` covers the
 *   whole day in local time (00:00:00.000 through 23:59:59.999).
 *
 * ## Failure semantics
 *
 * - `validateDateRange` returns a human-readable message for invalid dates
 *   or for a start date after the end date; the component shows that message
 *   and renders no results until the range is fixed.
 * - `filterTransactionsByTypeAndDate` throws for invalid or reversed bounds
 *   instead of silently returning the wrong rows.
 * - Filtering never mutates the input array or its items.
 */

export type TransactionTypeFilterValue =
  | 'transfer'
  | 'mint'
  | 'burn'
  | 'trade'
  | 'dividend'
  | 'lock'
  | 'unlock'
  | 'stake'
  | 'unstake'
  | 'all';

/** Minimal shape needed to filter a transaction. */
export interface TransactionFilterInput {
  type: string;
  date: Date | string | number;
}

export interface TransactionFilterCriteria {
  type?: TransactionTypeFilterValue;
  dateFrom?: string;
  dateTo?: string;
}

const DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Parse a date filter value into a local Date.
 *
 * `YYYY-MM-DD` is parsed as local midnight (not UTC) so day boundaries match
 * the user's calendar. Other parseable date strings are accepted. Returns
 * `null` for empty or invalid input.
 */
export function parseFilterDate(value: string | undefined): Date | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;

  const match = DATE_ONLY_REGEX.exec(trimmed);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);
    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }
    return date;
  }

  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Validate a date-range filter. Returns `null` when the range is valid (or
 * empty), otherwise a message suitable for an inline form error.
 */
export function validateDateRange(start?: string, end?: string): string | null {
  const hasStart = typeof start === 'string' && start.trim() !== '';
  const hasEnd = typeof end === 'string' && end.trim() !== '';

  const startDate = hasStart ? parseFilterDate(start) : null;
  const endDate = hasEnd ? parseFilterDate(end) : null;

  if (hasStart && !startDate) {
    return 'Start date is not a valid date. Use YYYY-MM-DD.';
  }
  if (hasEnd && !endDate) {
    return 'End date is not a valid date. Use YYYY-MM-DD.';
  }
  if (startDate && endDate && startDate.getTime() > endDate.getTime()) {
    return 'Start date must be on or before the end date.';
  }
  return null;
}

function toTimestamp(value: Date | string | number): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  return new Date(value).getTime();
}

/**
 * Filter transactions by type and inclusive date range.
 *
 * `type` omitted or `'all'` keeps every type. `dateFrom` and `dateTo` are
 * optional; `dateTo` is inclusive to the end of that local day.
 *
 * Throws when `dateFrom` / `dateTo` is invalid or `dateFrom` is after
 * `dateTo` — call `validateDateRange` first to show a friendly message.
 */
export function filterTransactionsByTypeAndDate<T extends TransactionFilterInput>(
  transactions: T[],
  criteria: TransactionFilterCriteria = {}
): T[] {
  const dateError = validateDateRange(criteria.dateFrom, criteria.dateTo);
  if (dateError) {
    throw new Error(dateError);
  }

  const type = criteria.type ?? 'all';
  const start = criteria.dateFrom && criteria.dateFrom.trim() !== ''
    ? parseFilterDate(criteria.dateFrom)
    : null;
  const end = criteria.dateTo && criteria.dateTo.trim() !== ''
    ? parseFilterDate(criteria.dateTo)
    : null;
  if (end) {
    end.setHours(23, 59, 59, 999);
  }

  return transactions.filter((tx) => {
    if (type !== 'all' && tx.type !== type) return false;

    if (start || end) {
      const ts = toTimestamp(tx.date);
      if (Number.isNaN(ts)) return false;
      if (start && ts < start.getTime()) return false;
      if (end && ts > end.getTime()) return false;
    }

    return true;
  });
}
