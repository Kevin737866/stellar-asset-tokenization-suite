# CLI Mainnet Write Confirmation

> Drips Wave issue
> [#413](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/413)
> — `feat(sdk-cli): Add an explicit confirmation prompt for mainnet write operations`.
> Implementation: `sdk/src/cli.ts`.

## Behavior

The write commands `create-pool` and `liquidate` require explicit confirmation
when `--network mainnet` is used. Other networks (`testnet`, `futurenet`,
`standalone`) are unchanged and do not prompt.

A mainnet write command proceeds only when one of these is true:

1. `--confirm-mainnet` is passed on the command line (non-interactive use).
2. The command runs in a terminal (TTY) and the operator types `confirm` at the
   prompt. Any other answer cancels the operation.
3. In `--interactive` mode, the operator completes the guided prompts, answers
   `yes` to the settings review, and then types `confirm` at the extra mainnet
   prompt.

The confirmation is checked after input validation and before any network call,
signing or submission.

## Failure semantics

- Exit `2` (`CliValidationError`) when a mainnet write command has no
  `--confirm-mainnet` flag, no terminal is attached, or the confirmation is
  declined. The message starts with `Refusing to run ... on mainnet` or
  `Mainnet ... was not confirmed`.
- A rejected or unconfirmed run makes no Horizon/RPC call and submits no
  transaction, so it leaves no partial state change.
- With `--json`, an unconfirmed run keeps the structured error contract:
  stdout is empty and stderr contains
  `{ "ok": false, "exitCode": 2, "error": "..." }`.

## Authorization

`--confirm-mainnet` is an explicit operator intent check. It does not replace
authorization: `create-pool` still requires the depositor `--secret`, and
`liquidate` still requires the authorized admin `--secret` plus the
collateralization check (or `--force`).

## Programmatic seam

`CliDeps.confirmMainnet(command, network)` lets tests (or embedders) provide the
confirmation decision without a terminal. It is called only for mainnet runs
that do not pass `--confirm-mainnet`. Returning `false` rejects with exit `2`.

## Help text

Both commands list `--confirm-mainnet` in their `--help` output, and the global
help explains the mainnet rule.

## Verification

```bash
npm test -- --runInBand sdk/src/__tests__/cli.mainnetConfirmation.test.ts
```
