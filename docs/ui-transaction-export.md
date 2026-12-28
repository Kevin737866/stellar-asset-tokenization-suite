# Transaction History — Export Visible History

> Drips Wave issue
> [#433](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/433)
> — `feat(ui-dashboard): Add an export action for visible transaction history`.
> Implementation: `ui/src/components/transactionExport.ts` and
> `ui/src/components/TransactionHistory.tsx`.

## Behavior

`TransactionHistory` has an **Export CSV** button next to the results
summary. It exports the **visible** history: the currently filtered and
sorted transactions, across all pages (not only the current page).

The file is named `transactions-<UTC timestamp>.csv`, for example
`transactions-20260420-143005.csv`, and has the columns:

`id, type, tokenAddress, tokenSymbol, amount, counterparty,
counterpartyLabel, date, status, txHash, price, fee`

Dates are ISO-8601 strings. Missing optional fields (`counterpartyLabel`,
`price`, `fee`) become empty cells.

Pure helpers in `transactionExport.ts`:

| Function | Purpose |
| --- | --- |
| `escapeCsvCell(value)` | Escape one CSV cell; quote commas/quotes/newlines; neutralise formula prefixes (`=`, `+`, `-`, `@`, tab, CR) with a leading `'`. |
| `buildTransactionsCsv(transactions)` | Build the full CSV text. |
| `transactionExportFilename(now)` | Deterministic UTC-based filename. |
| `buildTransactionsExport(transactions, { now })` | Return `{ filename, mimeType, content, rowCount }`. |

## Input, authorization and failure semantics

- The button is disabled when the visible list is empty.
- An empty list is still a valid input for `buildTransactionsExport`: it
  returns a header-only CSV with `rowCount: 0`.
- Non-array input throws an explicit error (`expected an array`).
- Export is a local download: it never signs, sends, or changes chain state.
  It only reads the rows already shown to the user in this browser session..
- If the browser download is unavailable or fails, the component keeps the
  table unchanged and shows an inline alert (`role="alert"`).

## Verification

```bash
cd ui && npm run type-check
npm test -- --runInBand ui/src/components/__tests__/transactionExport.test.ts
```
