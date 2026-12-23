/**
 * CSV export for the visible transaction history.
 *
 * Drips Wave issue
 * [#433](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/433)
 * — `feat(ui-dashboard): Add an export action for visible transaction history`.
 *
 * Framework-free so the export rules are unit-testable with the plain Node
 * Jest setup. `TransactionHistory.tsx` builds the export from the currently
 * filtered and sorted transactions (the same rows the table shows, across all
 * pages) and triggers the browser download.
 *
 * ## Input and failure semantics
 *
 * - An empty transaction list is valid: the CSV contains only the header row.
 * - CSV cells escape quotes, commas and newlines, and neutralise spreadsheet
 *   formula prefixes (`=`, `+`, `-`, `@`, tab, CR) with a leading apostrophe.
 * - Exported dates are ISO-8601 strings; missing optional fields become empty
 *   cells.
 * - Building an export never mutates the input list or its items.
 */

export interface ExportableTransaction {
  id: string;
  type: string;
  token: string;
  tokenSymbol: string;
  amount: string;
  counterparty: string;
  counterpartyLabel?: string;
  date: Date | string | number;
  status: string;
  txHash: string;
  price?: string;
  fee?: string;
}

export interface TransactionExportOptions {
  /** Clock used for the filename; defaults to `new Date()`. */
  now?: Date;
}

export interface TransactionExportFile {
  filename: string;
  mimeType: string;
  content: string;
  rowCount: number;
}

export const TRANSACTION_EXPORT_HEADERS = [
  'id',
  'type',
  'tokenAddress',
  'tokenSymbol',
  'amount',
  'counterparty',
  'counterpartyLabel',
  'date',
  'status',
  'txHash',
  'price',
  'fee',
] as const;

const FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;

/** Escape one CSV cell and neutralise spreadsheet formula injection. */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_PREFIX_REGEX.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text)) {
    text = `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function exportDate(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** Build the CSV for the given transactions. */
export function buildTransactionsCsv(transactions: ExportableTransaction[]): string {
  const lines = [TRANSACTION_EXPORT_HEADERS.join(',')];
  for (const tx of transactions) {
    lines.push(
      [
        tx.id,
        tx.type,
        tx.token,
        tx.tokenSymbol,
        tx.amount,
        tx.counterparty,
        tx.counterpartyLabel ?? '',
        exportDate(tx.date),
        tx.status,
        tx.txHash,
        tx.price ?? '',
        tx.fee ?? '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `${lines.join('\n')}\n`;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/** Deterministic filename, e.g. `transactions-20260420-143005.csv`. */
export function transactionExportFilename(now: Date = new Date()): string {
  const date = Number.isNaN(now.getTime()) ? new Date(0) : now;
  const stamp = `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(
    date.getUTCDate()
  )}-${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}`;
  return `transactions-${stamp}.csv`;
}

/**
 * Build an export file for the visible transactions (filtered + sorted).
 * Never throws for an empty list; returns a header-only CSV with rowCount 0.
 */
export function buildTransactionsExport(
  transactions: ExportableTransaction[],
  options: TransactionExportOptions = {}
): TransactionExportFile {
  if (!Array.isArray(transactions)) {
    throw new Error('Cannot export transactions: expected an array');
  }
  return {
    filename: transactionExportFilename(options.now),
    mimeType: 'text/csv;charset=utf-8',
    content: buildTransactionsCsv(transactions),
    rowCount: transactions.length,
  };
}
