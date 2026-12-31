/**
 * Regression tests for visible transaction history export (issue #433).
 * Covers CSV shape, escaping, formula injection, boundaries and immutability.
 */
import {
  TRANSACTION_EXPORT_HEADERS,
  buildTransactionsCsv,
  buildTransactionsExport,
  escapeCsvCell,
  transactionExportFilename,
  ExportableTransaction,
} from '../transactionExport';

function tx(overrides: Partial<ExportableTransaction> = {}): ExportableTransaction {
  return {
    id: 'tx-1',
    type: 'transfer',
    token: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
    tokenSymbol: 'TPROP',
    amount: '100.5',
    counterparty: 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
    counterpartyLabel: 'Alice',
    date: new Date('2026-04-20T14:30:05.000Z'),
    status: 'completed',
    txHash: 'a'.repeat(64),
    price: '1.25',
    fee: '0.01',
    ...overrides,
  };
}

describe('escapeCsvCell', () => {
  it('returns empty text for null and undefined', () => {
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(undefined)).toBe('');
  });

  it('leaves plain text untouched', () => {
    expect(escapeCsvCell('transfer')).toBe('transfer');
    expect(escapeCsvCell('100.5')).toBe('100.5');
  });

  it('quotes cells with commas, quotes and newlines', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"');
  });

  it('neutralises spreadsheet formula prefixes', () => {
    expect(escapeCsvCell('=1+1')).toBe("'=1+1");
    expect(escapeCsvCell('+SUM(A1)')).toBe("'+SUM(A1)");
    expect(escapeCsvCell('-2')).toBe("'-2");
    expect(escapeCsvCell('@cmd')).toBe("'@cmd");
    expect(escapeCsvCell('\tformula')).toBe("'\tformula");
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe(
      '"\'=HYPERLINK(""http://x"",""y"")"'
    );
  });

  it('serialises Date values as ISO strings', () => {
    expect(escapeCsvCell(new Date('2026-04-20T14:30:05.000Z'))).toBe('2026-04-20T14:30:05.000Z');
  });
});

describe('buildTransactionsCsv', () => {
  it('writes the header and one row per transaction', () => {
    const csv = buildTransactionsCsv([tx(), tx({ id: 'tx-2', type: 'mint' })]);
    const lines = csv.trimEnd().split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe(TRANSACTION_EXPORT_HEADERS.join(','));
    expect(lines[1]).toContain('tx-1,transfer,');
    expect(lines[2]).toContain('tx-2,mint,');
    expect(lines[1]).toContain('2026-04-20T14:30:05.000Z');
  });

  it('returns a header-only CSV for an empty list (boundary)', () => {
    const csv = buildTransactionsCsv([]);
    expect(csv).toBe(`${TRANSACTION_EXPORT_HEADERS.join(',')}\n`);
  });

  it('leaves missing optional fields as empty cells', () => {
    const csv = buildTransactionsCsv([
      tx({ counterpartyLabel: undefined, price: undefined, fee: undefined }),
    ]);
    const cells = csv.trimEnd().split('\n')[1].split(',');
    // counterpartyLabel is index 6, price index 10, fee index 11
    expect(cells[6]).toBe('');
    expect(cells[10]).toBe('');
    expect(cells[11]).toBe('');
  });

  it('escapes untrusted fields', () => {
    const csv = buildTransactionsCsv([
      tx({ counterpartyLabel: 'Evil, "Trader"', txHash: '=CMD()' }),
    ]);
    expect(csv).toContain('"Evil, ""Trader"""');
    expect(csv).toContain("'=CMD()");
  });

  it('handles an invalid date without crashing', () => {
    const csv = buildTransactionsCsv([tx({ date: 'not-a-date' })]);
    expect(csv.trimEnd().split('\n')[1]).toContain(',,');
  });

  it('does not mutate the input array or items', () => {
    const items = [tx()];
    const snapshot = items.map((item) => ({ ...item }));
    buildTransactionsCsv(items);
    expect(items).toEqual(snapshot);
  });
});

describe('transactionExportFilename', () => {
  it('uses a UTC timestamp', () => {
    expect(transactionExportFilename(new Date('2026-04-20T14:30:05.000Z'))).toBe(
      'transactions-20260420-143005.csv'
    );
  });

  it('falls back to the Unix epoch for an invalid date', () => {
    expect(transactionExportFilename(new Date('invalid'))).toBe('transactions-19700101-000000.csv');
  });
});

describe('buildTransactionsExport', () => {
  it('returns the file metadata, CSV content and row count', () => {
    const file = buildTransactionsExport([tx(), tx({ id: 'tx-2' })], {
      now: new Date('2026-04-20T14:30:05.000Z'),
    });

    expect(file).toMatchObject({
      filename: 'transactions-20260420-143005.csv',
      mimeType: 'text/csv;charset=utf-8',
      rowCount: 2,
    });
    expect(file.content.startsWith(TRANSACTION_EXPORT_HEADERS.join(','))).toBe(true);
  });

  it('accepts an empty visible list with rowCount 0', () => {
    const file = buildTransactionsExport([], { now: new Date('2026-04-20T14:30:05.000Z') });
    expect(file.rowCount).toBe(0);
    expect(file.content).toBe(`${TRANSACTION_EXPORT_HEADERS.join(',')}\n`);
  });

  it('throws an explicit error for non-array input', () => {
    expect(() => buildTransactionsExport(null as unknown as ExportableTransaction[])).toThrow(
      'expected an array'
    );
  });
});
