# CLI Command: verify-contracts

> Drips Wave issue
> [#416](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/416)
> — `feat(sdk-cli): Add a command to verify configured contract addresses`.
> Implementation: `sdk/src/cli.ts`.

## Behavior

`verify-contracts` checks that every configured contract address is present
and is a valid 56-character uppercase Stellar address (same rule as the CLI's
`validators.contractAddress`). It is read-only: it makes no network call and
changes no state.

```bash
node dist/cli.js verify-contracts [--network <network>] [--env-file <file> | --addresses <file>]
```

| Option | Default | Notes |
| --- | --- | --- |
| `--network` | `testnet` | `testnet`, `mainnet`, `futurenet`, `standalone`. Only used for validation and the report header. |
| `--env-file <file>` | none | Read `KEY=VALUE` lines (also accepts a JSON object file). |
| `--addresses <file>` | none | Alias of `--env-file`. |

Checked keys (from `CONTRACT_ADDRESS_ENV_VARS`):

| Contract | Environment variable |
| --- | --- |
| `ASSET_FACTORY` | `ASSET_FACTORY_ADDRESS` |
| `COMPLIANCE_REGISTRY` | `COMPLIANCE_REGISTRY_ADDRESS` |
| `DIVIDEND_DISTRIBUTOR` | `DIVIDEND_DISTRIBUTOR_ADDRESS` |
| `SECONDARY_MARKET` | `SECONDARY_MARKET_ADDRESS` |
| `CUSTODY_VALIDATOR` | `CUSTODY_VALIDATOR_ADDRESS` |
| `RWA_TOKEN` | `RWA_TOKEN_ADDRESS` |

File files can use the environment variable names or the contract names
(`ASSET_FACTORY`). Values may be quoted. In a `.env` file, blank lines and
`#` comments are ignored and an optional `export ` prefix is accepted.

If no file flag is given, addresses are read from `process.env`.

## Authorization and failure semantics

The command has no authorization requirement: it only reads configuration and
never signs or submits anything.

- Exit `0`: all configured addresses are valid.
- Exit `2`: a flag is invalid (`--network`, missing file path), the file
  cannot be read or parsed, or one or more addresses are missing, empty or
  malformed. The per-contract report is printed before the error.

A failed run leaves no partial state because the command never writes files or
chain state.

## Verification

```bash
npm test -- --runInBand sdk/src/__tests__/cli.verifyContracts.test.ts
```
