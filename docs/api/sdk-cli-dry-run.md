# CLI Dry-Run Mode for Write Commands

> Drips Wave issue
> [#412](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/412)
> — `feat(sdk-cli): Add a dry-run mode for contract write commands`.
> Implementation: `sdk/src/cli.ts`.

## Behavior

The write commands `create-pool` and `liquidate` accept `--dry-run`.

- **`create-pool --dry-run`**: validates all options, loads the account
  (read-only), checks trustlines, builds the transaction (trustline operations
  plus the liquidity pool deposit), then stops. The transaction is not signed
  and not submitted.
- **`liquidate --dry-run`**: validates all options, runs the read-only
  collateralization check (unless `--force` is set), then stops. It does not
  sign or submit a transaction and does not trigger the insurance claim.

Without `--dry-run`, behavior is unchanged.

## Output

With `--json`, the success object includes the dry-run markers:

```json
{
  "ok": true,
  "command": "create-pool",
  "network": "testnet",
  "hash": null,
  "ledger": null,
  "skipped": true,
  "dryRun": true,
  "poolId": "…"
}
```

| Field | Value on dry run |
| --- | --- |
| `hash` | `null` (nothing submitted) |
| `ledger` | `null` (nothing submitted) |
| `skipped` | `true` |
| `dryRun` | `true` |

In human-readable mode, a line starting with `(dry run)` explains that no
transaction was submitted. In `--json` mode progress logs, including that
line, go to stderr so stdout stays one JSON document.

## Failure semantics

- Input validation runs before any network call. Invalid input exits `2`
  and never reaches submission, with or without `--dry-run`.
- If validation or a read-only network check fails, the command follows the
  existing exit codes (`2` validation, `4` network) and mutates nothing.
- A failed or dry-run invocation leaves no partial state change: no
  transaction is signed, no transaction is submitted and no claim is
  triggered.

## Authorization

`--dry-run` does not weaken authorization: `--secret` is still required and
validated for both commands, and `--force` semantics for `liquidate` are
unchanged. Because dry-run never submits, the secret is an input check only
and is not used to sign.

## Verification

```bash
npm test -- --runInBand sdk/src/__tests__/cli.dryRun.test.ts
```
