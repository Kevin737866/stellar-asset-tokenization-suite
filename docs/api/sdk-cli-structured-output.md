# CLI Structured Output for Transaction Identifiers

> Drips Wave issue
> [#415](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/415)
> — `feat(sdk-cli): Add structured CLI output for transaction identifiers`.
> Implementation: `sdk/src/cli.ts`.

## Behavior

The transaction commands `create-pool` and `liquidate` accept `--json`.

- **Without `--json`**: output is unchanged (human-readable logs on stdout).
- **With `--json`**: stdout contains exactly one JSON object. Progress logs
  are written to stderr instead.

Success output (`ok: true`):

```json
{
  "ok": true,
  "command": "create-pool",
  "network": "testnet",
  "hash": "…",
  "ledger": 42,
  "poolId": "…"
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `ok` | `true` | Marks a successful run. |
| `command` | `"create-pool" \| "liquidate"` | Command that ran. |
| `network` | `string` | Network name used (`testnet`, `mainnet`, `futurenet`, `standalone`). |
| `hash` | `string \| null` | Transaction hash from Horizon; `null` when no transaction was submitted. |
| `ledger` | `number \| null` | Ledger number when the network reports it, else `null`. |
| `poolId` | `string` | `create-pool` only: liquidity pool id. |
| `assetId` | `string` | `liquidate` only: RWA token contract address. |
| `custodyValidator` | `string` | `liquidate` only: custody validator contract address. |
| `skipped` | `boolean` | `liquidate` only: `true` when the asset is fully backed, so no transaction was submitted (`hash` and `ledger` are `null`). |

## Failure semantics

On failure, stdout is empty and stderr contains one JSON object:

```json
{ "ok": false, "exitCode": 2, "error": "Missing required option --secret" }
```

Exit codes are unchanged: `2` validation/input error, `4` network failure,
`1` unexpected error. Help text is not printed to stdout in `--json` mode.
A failed run never submits a transaction, so no partial state change occurs.

## Authorization

`--json` only changes output formatting. It does not change authorization:
`create-pool` still requires the depositor `--secret`, and `liquidate`
still requires the authorized admin `--secret` plus the collateralization
check (or an explicit `--force`).

## Verification

```bash
npm test -- --runInBand sdk/src/__tests__/cli.structuredOutput.test.ts
```
