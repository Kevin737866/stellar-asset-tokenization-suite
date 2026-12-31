# Machine-Readable JSON Output for Read-Only CLI Commands

> Drips Wave issue
> [#408](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/408)
> — `feat(sdk-cli): Add machine-readable JSON output for read-only CLI commands`.
> Implementation: `sdk/src/cli.ts`.

## Behavior

The read-only commands `generate-types` and `verify-contracts` accept `--json`.

- **Without `--json`**: output is unchanged (human-readable report on stdout).
- **With `--json`**: stdout contains exactly one JSON object. Human-readable
  report lines are suppressed. No network state or files are changed beyond
  the existing `generate-types --out` behavior.

### `verify-contracts --json`

Success output (`ok: true`):

```json
{
  "ok": true,
  "command": "verify-contracts",
  "network": "testnet",
  "source": "process.env",
  "valid": true,
  "contracts": [
    {
      "contract": "ASSET_FACTORY",
      "envVar": "ASSET_FACTORY_ADDRESS",
      "address": "G…",
      "valid": true
    }
  ]
}
```

Each entry in `contracts` has `contract`, `envVar`, `address` (`null` when
missing) and `valid`. Invalid entries add an `error` string. `source` is
`process.env` or the `--env-file`/`--addresses` path.

### `generate-types --json`

Success output (`ok: true`):

```json
{
  "ok": true,
  "command": "generate-types",
  "schemasLoaded": 1,
  "declaredTypes": ["Example", "ExampleClient"],
  "warnings": [],
  "outFile": null,
  "written": false,
  "dryRun": false,
  "code": "export interface Example {}\n"
}
```

| Field | Type | Notes |
| --- | --- | --- |
| `schemasLoaded` | `number` | Number of schema files/contracts loaded. |
| `declaredTypes` | `string[]` | Names of the generated types. |
| `warnings` | `string[]` | Name-collision warnings. |
| `outFile` | `string \| null` | Value of `--out`, or `null`. |
| `written` | `boolean` | `true` only when `--out` was written. |
| `dryRun` | `boolean` | `true` when `--dry-run` was set. |
| `code` | `string` | The generated TypeScript source. |

## Failure semantics

On failure, stdout is empty and stderr contains one JSON object:

```json
{ "ok": false, "exitCode": 2, "error": "1 of 6 configured contract address(es) are missing or invalid" }
```

Exit codes are unchanged: `2` validation/input error (missing or malformed
addresses, unsupported network, unreadable file, missing generator input),
`4` network failure when fetching contract schemas, `1` unexpected error.
Both commands are read-only, so a failed run leaves no partial state change.

## Authorization

Neither command signs, submits or mutates chain state, so they require no
secret key or authorization. `--json` only changes output formatting.

## Verification

```bash
npm test -- --runInBand sdk/src/__tests__/cli.readonlyJson.test.ts
```
