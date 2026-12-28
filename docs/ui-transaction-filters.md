# Transaction History — Type and Date-Range Filters

> Drips Wave issue
> [#430](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/430)
> — `feat(ui-dashboard): Add filters for transaction type and date range`.
> Implementation: `ui/src/components/transactionFilters.ts` and
> `ui/src/components/TransactionHistory.tsx`.

## Behavior

`TransactionHistory` filters the transaction list by:

- **Type** — `All Types` or one of `transfer`, `mint`, `burn`, `trade`,
  `dividend`, `lock`, `unlock`, `stake`, `unstake`.
- **Date range** — optional start date and end date (`YYYY-MM-DD` from
  the date inputs). Both bounds are inclusive; the end date covers the whole
  local day (`00:00:00.000` – `23:59:59.999`).

The pure rules live in `transactionFilters.ts`:

| Function | Purpose |
| --- | --- |
| `parseFilterDate(value)` | Parse `YYYY-MM-DD` as local midnight; returns `null` for empty or invalid input. |
| `validateDateRange(start, end)` | Return an error message for invalid dates or when start is after end; otherwise `null`. |
| `filterTransactionsByTypeAndDate(transactions, criteria)` | Apply the type filter and the inclusive date range without mutating input. |

## Failure semantics

- An invalid date or a start date after the end date shows an inline alert
  (`role="alert"`) and renders zero results. The date inputs get
  `aria-invalid`.
- `filterTransactionsByTypeAndDate` throws for invalid or reversed bounds;
  the component calls `validateDateRange` first so users see the message
  instead of an exception.
- Changing any filter resets pagination to page 1. Filtering never mutates
  the input transaction array.

## Verification

```bash
cd ui && npm run type-check
npm test -- --runInBand ui/src/components/__tests__/transactionFilters.test.ts
```
