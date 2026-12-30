import {
  Asset,
  LiquidityPoolAsset,
  Operation,
  TransactionBuilder,
  Keypair,
  Horizon
} from 'stellar-sdk';
import * as readline from 'readline';
import { STELLAR_NETWORKS } from './constants';
import { CustodyClient } from './custody';
import { runTypeGenerator } from './typeGenerator';

// ─────────────────────────────────────────────────────────────────────────────
// Environment variable validation
// ─────────────────────────────────────────────────────────────────────────────

export interface EnvRequirement {
  name: string;
  description: string;
}

/** Raised when a required environment variable is missing or blank. */
export class MissingEnvironmentVariableError extends Error {
  readonly missing: string[];

  constructor(requirements: EnvRequirement[]) {
    const names = requirements.map((req) => `${req.name} (${req.description})`).join(', ');
    super(`Missing required environment variable(s): ${names}`);
    this.name = 'MissingEnvironmentVariableError';
    this.missing = requirements.map((req) => req.name);
// CLI errors and exit codes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Base error for CLI failures that carry a process exit code.
 * Exit codes: 0 success, 1 unexpected, 2 validation, 4 network.
 */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.name = new.target.name;
    this.exitCode = exitCode;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Resolves required environment variables before any network client is built.
 * Blank or whitespace-only values are treated as missing.
 */
export function validateRequiredEnv(
  requirements: EnvRequirement[],
  env: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const resolved: Record<string, string> = {};
  const missing: EnvRequirement[] = [];

  for (const req of requirements) {
    const value = env[req.name];
    if (typeof value !== 'string' || value.trim().length === 0) {
      missing.push(req);
    } else {
      resolved[req.name] = value.trim();
    }
  }

  if (missing.length > 0) {
    throw new MissingEnvironmentVariableError(missing);
  }

  return resolved;
}

/**
 * Reads the signing secret from `--secret-env`, an `env:NAME` reference in
 * `--secret`, or returns the literal `--secret` value unchanged.
 */
export function resolveSecretValue(
  options: Record<string, string>,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  if (options['secret-env']) {
    const name = options['secret-env'] === 'true' ? 'STELLAR_SECRET' : options['secret-env'].trim();
    if (!name) {
      throw new Error('Invalid --secret-env: environment variable name cannot be empty');
    }
    return validateRequiredEnv(
      [{ name, description: 'Stellar signing secret key' }],
      env
    )[name];
  }

  const secret = options['secret'];
  if (!secret || secret === 'true') {
    return undefined;
  }
  if (secret.startsWith('env:')) {
    const name = secret.slice(4).trim();
    if (!name) {
      throw new Error('Invalid env: reference in --secret: environment variable name cannot be empty');
    }
    return validateRequiredEnv(
      [{ name, description: 'Stellar signing secret key' }],
      env
    )[name];
  }

  return secret;
}

/** Optional seams for tests; production uses real clients and process.env. */
export interface CliDeps {
  env?: NodeJS.ProcessEnv;
  createHorizonServer?: (horizonUrl: string) => Horizon.Server;
  createCustodyClient?: (
    contractId: string,
    horizonUrl: string,
    passphrase: string
  ) => CustodyClient;
/** Invalid or missing CLI input. Exits with code 2. */
export class CliValidationError extends CliError {
  constructor(message: string) {
    super(message, 2);
  }
}

/** Horizon/RPC/network request failure. Exits with code 4. */
export class CliNetworkError extends CliError {
  constructor(message: string) {
    super(message, 4);
  }
}

function cliErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Structured output emitted on stdout when a transaction command runs with
 * `--json`. Progress messages are written to stderr in that mode, so stdout
 * is always exactly one JSON document.
 */
export interface TransactionIdentifierOutput {
  ok: true;
  command: 'create-pool' | 'liquidate';
  network: string;
  /** Transaction hash returned by Horizon (`null` when nothing was submitted). */
  hash: string | null;
  /** Ledger number when reported by the network, otherwise `null`. */
  ledger: number | null;
  /** True when the command stopped without submitting a transaction. */
  skipped?: boolean;
  /** True when `--dry-run` was used: inputs were checked, nothing was submitted. */
  dryRun?: boolean;
  /** Liquidity pool id (create-pool only). */
  poolId?: string;
  /** RWA token contract address (liquidate only). */
  assetId?: string;
  /** Custody validator contract address (liquidate only). */
  custodyValidator?: string;
}

/** Structured error emitted on stderr when `--json` is set. */
export interface CliStructuredErrorOutput {
  ok: false;
  exitCode: number;
  error: string;
}

/** Structured output emitted on stdout for `generate-types --json`. */
export interface GenerateTypesOutput {
  ok: true;
  command: 'generate-types';
  schemasLoaded: number;
  declaredTypes: string[];
  warnings: string[];
  outFile: string | null;
  written: boolean;
  dryRun: boolean;
  code: string;
}

/** Structured output emitted on stdout for `verify-contracts --json`. */
export interface VerifyContractsOutput extends VerifyContractsResult {
  ok: true;
  command: 'verify-contracts';
}

let jsonMode = false;

/** Progress log: stdout in text mode, stderr in --json mode. */
function logInfo(message: string): void {
  if (jsonMode) {
    console.error(message);
  } else {
    console.log(message);
  }
}

function normalizeLedger(ledger: unknown): number | null {
  return typeof ledger === 'number' && Number.isFinite(ledger) ? ledger : null;
}

/** Optional network seams for tests; production uses real Horizon servers. */
export interface CliDeps {
  createHorizonServer?: (
    horizonUrl: string
  ) => Pick<Horizon.Server, 'loadAccount' | 'submitTransaction'>;
  /**
   * Confirmation seam for mainnet write commands. Receives the command name
   * and network, and resolves true only when the operator confirmed. Tests
   * inject this instead of driving stdin.
   */
  confirmMainnet?: (command: string, network: string) => Promise<boolean>;
}

// ─────────────────────────────────────────────────────────────────────────────
// Asset utilities
// ─────────────────────────────────────────────────────────────────────────────

// Helper to parse asset string
function parseAsset(assetStr: string): Asset {
  if (assetStr.toUpperCase() === 'XLM' || assetStr.toUpperCase() === 'NATIVE') {
    return Asset.native();
  }
  const parts = assetStr.split(':');
  if (parts.length !== 2) {
    throw new CliValidationError(`Invalid asset format: "${assetStr}". Expected "XLM" or "CODE:ISSUER"`);
  }
  return new Asset(parts[0], parts[1]);
}

// Compare two assets lexicographically
function compareAssets(a: Asset, b: Asset): number {
  if (a.isNative() && b.isNative()) return 0;
  if (a.isNative()) return -1;
  if (b.isNative()) return 1;

  const codeCompare = a.getCode().localeCompare(b.getCode());
  if (codeCompare !== 0) return codeCompare;

  return a.getIssuer().localeCompare(b.getIssuer());
}

// ─────────────────────────────────────────────────────────────────────────────
// Help text
// ─────────────────────────────────────────────────────────────────────────────

function printHelp() {
  console.log(`
Stellar RWA Suite CLI

Usage:
  node dist/cli.js <command> [options]
  node dist/cli.js --interactive
  node dist/cli.js -i

Commands:
  create-pool     Create and fund a Stellar liquidity pool
  liquidate       Liquidate an undercollateralized RWA position
  generate-types  Generate TypeScript types from Soroban contract schemas
  verify-contracts Verify the configured contract addresses for a network

All commands accept --json to print one machine-readable JSON object to stdout.
Transaction commands emit { ok, command, network, hash, ledger, ...ids };
generate-types and verify-contracts emit their report object. Progress logs
go to stderr, and failures emit a structured error object on stderr.

Mainnet safety:
  Write commands (create-pool, liquidate) on --network mainnet require an
explicit confirmation. Pass --confirm-mainnet for non-interactive use, or
answer the confirmation prompt when running in a terminal. Without
confirmation the command exits 2 before any network call or submission.

Global Options:
  --interactive, -i   Launch guided interactive prompt mode
  --help,       -h    Show this help message

Environment:
  STELLAR_SECRET   Default signing secret used with --secret-env
  Required environment variables are validated before any network access.

Run "node dist/cli.js <command> --help" for command-specific options.

Exit Codes:
  0  Success
  1  Unexpected error
  2  Validation or invalid input
  4  Network failure
`);
}

function printGenerateTypesHelp() {
  console.log(`
Stellar RWA Suite CLI - Type Generator

Generates a TypeScript module from Soroban contract SCHEMA (spec) entries:
interfaces for structs, discriminated unions / enums for Soroban unions and
enums, and a <Name>Client interface with one method signature per contract
function. Map, Vec, Option, tuples, BytesN and custom structs/enums are all
handled. A warning is emitted for any generated type whose name collides with
a manually-maintained type.

Usage:
  npx rwa-sdk generate-types --contracts <id[,id...]> --rpc-url <url> [options]
  npx rwa-sdk generate-types --schema <file.json> [--schema <file.json>...] [options]

Options:
  --contracts <ids>       Comma-separated contract ids to fetch from the network
  --rpc-url <url>         Soroban RPC URL (required with --contracts)
  --network <network>     Network passphrase preset: testnet, mainnet, futurenet,
                          standalone (used with --contracts; default: testnet)
  --schema <file.json>    Local schema JSON file (repeatable; array of spec
                          entries or { "entries": [...] })
  --out <file.ts>         Write the generated module here (default: stdout)
  --manual-types <file>   Manual types module to diff generated names against
                          (default: sdk/src/types.ts when present)
  --no-client             Do not emit the <Name>Client interface
  --dry-run               Print the result and warnings without writing --out
  --json                  Emit one JSON object with the generator result
  --help, -h              Show this help message
`);
}

function collectRepeated(args: string[], flag: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1] && !args[i + 1].startsWith('--')) {
      out.push(args[i + 1]);
      i++;
    }
  }
  return out;
}

async function runGenerateTypes(
  args: string[]
): Promise<GenerateTypesOutput | undefined> {
  if (args.includes('--help') || args.includes('-h')) {
    printGenerateTypesHelp();
    return;
  }

  const options = parseArgs(args);
  const contracts = (options['contracts'] || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const schemaFiles = collectRepeated(args, '--schema');
  if (options['schema'] && !schemaFiles.includes(options['schema']) && options['schema'] !== 'true') {
    schemaFiles.push(options['schema']);
  }

  if (contracts.length === 0 && schemaFiles.length === 0) {
    if (!jsonMode) printGenerateTypesHelp();
    throw new CliValidationError('Provide --contracts <ids> or at least one --schema <file.json>');
  }

  const networkName = options['network'] || 'testnet';
  const networkConfig = STELLAR_NETWORKS[networkName];
  if (contracts.length > 0 && !networkConfig) {
    throw new CliValidationError(`Unsupported network: "${networkName}". Supported: testnet, mainnet, futurenet, standalone`);
  }

  let manualTypesFile = options['manual-types'];
  if (!manualTypesFile) {
    const candidate = require('path').join(__dirname, 'types.ts');
    if (require('fs').existsSync(candidate)) manualTypesFile = candidate;
  }

  let result;
  try {
    result = await runTypeGenerator({
      schemaFiles,
      contracts,
      rpcUrl: options['rpc-url'],
      networkPassphrase: networkConfig?.passphrase,
      outFile: options['out'],
      emitClient: options['no-client'] !== 'true',
      manualTypesFile,
      dryRun: options['dry-run'] === 'true',
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    if (contracts.length > 0) {
      throw new CliNetworkError(`Failed to fetch contract schemas: ${cliErrorMessage(error)}`);
    }
    throw error;
  }

  const dryRun = options['dry-run'] === 'true';
  const output: GenerateTypesOutput = {
    ok: true,
    command: 'generate-types',
    schemasLoaded: result.schemasLoaded,
    declaredTypes: result.declaredTypes,
    warnings: result.warnings,
    outFile: result.outFile ?? options['out'] ?? null,
    written: result.written,
    dryRun,
    code: result.code,
  };

  if (!jsonMode) {
    console.log(`Loaded ${result.schemasLoaded} schema(s); declared ${result.declaredTypes.length} type(s).`);
    for (const warning of result.warnings) {
      console.warn(`⚠️  ${warning}`);
    }

    if (result.written) {
      console.log(`✅ Wrote ${result.outFile}`);
    } else if (options['out'] && dryRun) {
      console.log(`(dry run) would write ${options['out']}`);
      console.log(result.code);
    } else {
      console.log(result.code);
    }
  }

  return output;
}

function printCreatePoolHelp() {
  console.log(`
Stellar RWA Suite CLI - Pool Creation Command

Usage:
  node dist/cli.js create-pool [options]

Options:
  --asset-a <asset>      First asset (e.g. "XLM" or "CODE:ISSUER") [required]
  --asset-b <asset>      Second asset (e.g. "CODE:ISSUER") [required]
  --amount-a <amount>    Maximum amount of Asset A to deposit [required]
  --amount-b <amount>    Maximum amount of Asset B to deposit [required]
  --fee <fee>            Liquidity pool fee in basis points (default: 30)
  --secret <secret>      Secret key of the depositor, or env:VAR [required unless --secret-env]
  --secret-env [VAR]     Read signing secret from env var (default: STELLAR_SECRET)
  --network <network>    Stellar network: testnet, mainnet, futurenet, standalone (default: testnet)
  --horizon-url <url>    Horizon server URL (optional, overrides default for network)
  --slippage <slippage>  Slippage tolerance as a decimal (default: 0.01 for 1%)
  --json                 Emit one JSON object with the transaction identifiers
  --confirm-mainnet      Explicitly confirm a write operation on mainnet
                         (otherwise mainnet prompts, or fails with exit 2
                         when no terminal is attached)
  --help, -h             Show this help message
`);
}

function printLiquidateHelp() {
  console.log(`
Stellar RWA Suite CLI - Liquidate Command

Liquidates an undercollateralized RWA position by triggering an insurance claim
on the Custody Validator contract. The command first checks whether the position
is actually undercollateralized (collateral value < total token supply). Use
--force to skip the collateralization check and proceed unconditionally.

Usage:
  node dist/cli.js liquidate [options]

Options:
  --asset-id <address>          On-chain contract address of the RWA token [required]
  --custody-validator <address> Custody Validator contract address [required]
  --secret <secret>             Secret key of the admin, or env:VAR [required unless --secret-env]
  --secret-env [VAR]            Read signing secret from env var (default: STELLAR_SECRET)
  --reason <reason>             Short reason code for the claim (default: "undercollateralized")
  --evidence-hash <hash>        64-character hex evidence hash (32 bytes) [required]
  --network <network>           Stellar network: testnet, mainnet, futurenet, standalone (default: testnet)
  --horizon-url <url>           Horizon server URL (optional, overrides default for network)
  --force                       Skip collateralization check and liquidate unconditionally
  --json                        Emit one JSON object with the transaction identifiers
  --confirm-mainnet             Explicitly confirm a write operation on mainnet
                                (otherwise mainnet prompts, or fails with exit 2
                                when no terminal is attached)
  --help, -h                    Show this help message
`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Argument parsing
// ─────────────────────────────────────────────────────────────────────────────

function parseArgs(args: string[]): Record<string, string> {
  const options: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const val = args[i + 1];
      if (val && !val.startsWith('--')) {
        options[key] = val;
        i++;
      } else {
        options[key] = 'true';
      }
    }
  }
  return options;
}

// ─────────────────────────────────────────────────────────────────────────────
// Mainnet write-operation confirmation
// ─────────────────────────────────────────────────────────────────────────────

const MAINNET_CONFIRM_FLAG = 'confirm-mainnet';

/**
 * Guard for write commands on mainnet. Non-mainnet networks pass straight
 * through. On mainnet the caller must either pass `--confirm-mainnet`, confirm
 * through the injected test seam, or type `confirm` at the prompt. Any other
 * outcome throws CliValidationError (exit 2) before the command touches the
 * network or submits a transaction.
 */
async function requireMainnetConfirmation(
  command: 'create-pool' | 'liquidate',
  networkName: string,
  options: Record<string, string>,
  deps: CliDeps
): Promise<void> {
  if (networkName !== 'mainnet') return;
  if (options[MAINNET_CONFIRM_FLAG] === 'true') return;

  if (deps.confirmMainnet) {
    const confirmed = await deps.confirmMainnet(command, networkName);
    if (!confirmed) {
      throw new CliValidationError(
        `Mainnet ${command} was not confirmed. Pass --confirm-mainnet to confirm.`
      );
    }
    return;
  }

  if (!process.stdin.isTTY) {
    throw new CliValidationError(
      `Refusing to run ${command} on mainnet without confirmation. ` +
        `Pass --confirm-mainnet (or use --interactive) to confirm.`
    );
  }

  const output = jsonMode ? process.stderr : process.stdout;
  const rl = readline.createInterface({ input: process.stdin, output });
  let answer = '';
  try {
    answer = await new Promise<string>((resolve) => {
      rl.question(
        `Mainnet write operation (${command}). Type "confirm" to continue: `,
        resolve
      );
    });
  } finally {
    rl.close();
  }

  if (answer.trim().toLowerCase() !== 'confirm') {
    throw new CliValidationError(
      `Mainnet ${command} was not confirmed. Pass --confirm-mainnet to confirm.`
    );
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Interactive prompt helpers
// ─────────────────────────────────────────────────────────────────────────────

export interface PromptOptions {
  description?: string;
  defaultValue?: string;
  validate?: (input: string) => string | null; // returns error message or null
}

/**
 * Prompts the user for a single value, re-prompting on validation failure.
 * Exported so tests can spy on / mock it.
 */
export async function prompt(
  rl: readline.Interface,
  question: string,
  opts: PromptOptions = {}
): Promise<string> {
  const { description, defaultValue, validate } = opts;

  if (description) {
    console.log(`  ℹ  ${description}`);
  }

  const displayQuestion = defaultValue
    ? `  ${question} [${defaultValue}]: `
    : `  ${question}: `;

  return new Promise((resolve) => {
    const ask = () => {
      rl.question(displayQuestion, (answer) => {
        const value = answer.trim() === '' ? (defaultValue ?? '') : answer.trim();

        if (value === '') {
          console.log('  ⚠  This field is required.');
          ask();
          return;
        }

        if (validate) {
          const error = validate(value);
          if (error) {
            console.log(`  ⚠  ${error}`);
            ask();
            return;
          }
        }

        resolve(value);
      });
    };
    ask();
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared validators (exported for reuse in tests)
// ─────────────────────────────────────────────────────────────────────────────

export const validators = {
  network: (value: string): string | null => {
    const valid = ['testnet', 'mainnet', 'futurenet', 'standalone'];
    return valid.includes(value)
      ? null
      : `Must be one of: ${valid.join(', ')}`;
  },

  secret: (value: string): string | null => {
    try {
      Keypair.fromSecret(value);
      return null;
    } catch {
      return 'Invalid Stellar secret key (must start with "S" and be 56 characters)';
    }
  },

  asset: (value: string): string | null => {
    try {
      parseAsset(value);
      return null;
    } catch {
      return 'Invalid asset format. Use "XLM" for native, or "CODE:ISSUER" for non-native assets';
    }
  },

  positiveNumber: (value: string): string | null => {
    const n = parseFloat(value);
    return isNaN(n) || n <= 0 ? 'Must be a positive number' : null;
  },

  feeBasicPoints: (value: string): string | null => {
    const n = parseInt(value, 10);
    if (isNaN(n) || n <= 0 || n > 10000) {
      return 'Fee must be an integer between 1 and 10000 basis points';
    }
    return null;
  },

  slippage: (value: string): string | null => {
    const n = parseFloat(value);
    if (isNaN(n) || n < 0 || n >= 1) {
      return 'Slippage must be a decimal between 0 and 1 (e.g. 0.01 for 1%)';
    }
    return null;
  },

  contractAddress: (value: string): string | null => {
    if (!/^[A-Z0-9]{56}$/.test(value)) {
      return 'Must be a valid 56-character Stellar address (contract or account)';
    }
    return null;
  },

  evidenceHash: (value: string): string | null => {
    return /^[0-9a-fA-F]{64}$/.test(value)
      ? null
      : 'Must be a 64-character hexadecimal string (32 bytes)';
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Per-command interactive prompt flows
// ─────────────────────────────────────────────────────────────────────────────

export async function promptCreatePool(
  rl: readline.Interface
): Promise<Record<string, string>> {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Create Liquidity Pool — Guided Setup');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const network = await prompt(rl, 'Network', {
    description: 'Stellar network to connect to (testnet, mainnet, futurenet, standalone)',
    defaultValue: 'testnet',
    validate: validators.network,
  });

  const secret = await prompt(rl, 'Depositor secret key', {
    description: 'Secret key (starts with "S") of the account that will fund the pool',
    validate: validators.secret,
  });

  const assetA = await prompt(rl, 'Asset A', {
    description: 'First asset — use "XLM" for native Lumens, or "CODE:ISSUER" for other assets',
    validate: validators.asset,
  });

  const assetB = await prompt(rl, 'Asset B', {
    description: 'Second asset — use "CODE:ISSUER" format (e.g. USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN)',
    validate: validators.asset,
  });

  const amountA = await prompt(rl, 'Max amount of Asset A to deposit', {
    description: 'Maximum amount of Asset A you want to contribute to the pool',
    validate: validators.positiveNumber,
  });

  const amountB = await prompt(rl, 'Max amount of Asset B to deposit', {
    description: 'Maximum amount of Asset B you want to contribute to the pool',
    validate: validators.positiveNumber,
  });

  const fee = await prompt(rl, 'Pool fee (basis points)', {
    description: 'Fee charged per trade in basis points. 30 = 0.30%, the Stellar DEX standard',
    defaultValue: '30',
    validate: validators.feeBasicPoints,
  });

  const slippage = await prompt(rl, 'Slippage tolerance', {
    description: 'Maximum price ratio drift allowed (0.01 = 1%). Larger values reduce failed transactions in volatile markets',
    defaultValue: '0.01',
    validate: validators.slippage,
  });

  return {
    'asset-a': assetA,
    'asset-b': assetB,
    'amount-a': amountA,
    'amount-b': amountB,
    fee,
    secret,
    network,
    slippage,
  };
}

export async function promptLiquidate(
  rl: readline.Interface
): Promise<Record<string, string>> {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Liquidate RWA Position — Guided Setup');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  const network = await prompt(rl, 'Network', {
    description: 'Stellar network to connect to (testnet, mainnet, futurenet, standalone)',
    defaultValue: 'testnet',
    validate: validators.network,
  });

  const secret = await prompt(rl, 'Admin secret key', {
    description: 'Secret key of the authorized admin account that will trigger the liquidation',
    validate: validators.secret,
  });

  const assetId = await prompt(rl, 'RWA token contract address', {
    description: 'On-chain contract address of the RWA token to be liquidated',
    validate: validators.contractAddress,
  });

  const custodyValidator = await prompt(rl, 'Custody Validator contract address', {
    description: 'Address of the Custody Validator smart contract that holds collateral attestations',
    validate: validators.contractAddress,
  });

  const evidenceHash = await prompt(rl, 'Evidence hash', {
    description: 'A 64-character hex string (32 bytes) that references off-chain liquidation evidence',
    validate: validators.evidenceHash,
  });

  const reason = await prompt(rl, 'Reason code', {
    description: 'Short reason code logged on-chain explaining why the liquidation is triggered',
    defaultValue: 'undercollateralized',
  });

  const forceAnswer = await prompt(rl, 'Skip collateralization check? (yes/no)', {
    description: 'If "yes", the collateral verification step is bypassed and liquidation proceeds immediately',
    defaultValue: 'no',
  });

  const options: Record<string, string> = {
    'asset-id': assetId,
    'custody-validator': custodyValidator,
    secret,
    reason,
    'evidence-hash': evidenceHash,
    network,
  };

  if (forceAnswer.toLowerCase() === 'yes' || forceAnswer.toLowerCase() === 'y') {
    options['force'] = 'true';
  }

  return options;
}

// ─────────────────────────────────────────────────────────────────────────────
// Command selection prompt
// ─────────────────────────────────────────────────────────────────────────────

export async function promptCommandSelection(
  rl: readline.Interface
): Promise<string> {
  console.log('\n╔══════════════════════════════════════════╗');
  console.log('║    Stellar RWA Suite — Interactive CLI   ║');
  console.log('╚══════════════════════════════════════════╝\n');
  console.log('Available commands:\n');
  console.log('  1. create-pool  — Create and fund a Stellar liquidity pool');
  console.log('  2. liquidate    — Liquidate an undercollateralized RWA position\n');

  const raw = await prompt(rl, 'Select a command (create-pool / liquidate)', {
    description: 'You can type the command name or its number (1 or 2)',
    validate: (value) => {
      const normalized = value === '1' ? 'create-pool' : value === '2' ? 'liquidate' : value;
      return ['create-pool', 'liquidate'].includes(normalized)
        ? null
        : 'Please enter "create-pool" (or 1) or "liquidate" (or 2)';
    },
  });

  return raw === '1' ? 'create-pool' : raw === '2' ? 'liquidate' : raw;
}

// ─────────────────────────────────────────────────────────────────────────────
// Interactive mode entry point
// ─────────────────────────────────────────────────────────────────────────────

export async function runInteractive(
  rlOverride?: readline.Interface
): Promise<void> {
  const rl =
    rlOverride ??
    readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });

  const closeIfOwned = () => {
    if (!rlOverride) rl.close();
  };

  try {
    const command = await promptCommandSelection(rl);

    let options: Record<string, string>;
    if (command === 'create-pool') {
      options = await promptCreatePool(rl);
    } else {
      options = await promptLiquidate(rl);
    }

    // Show review summary, masking secret key
    console.log('\n──────────────────────────────────────────');
    console.log('  Review your inputs:');
    for (const [key, value] of Object.entries(options)) {
      const display = key === 'secret' ? '*'.repeat(8) : value;
      console.log(`    ${key}: ${display}`);
    }
    console.log('──────────────────────────────────────────\n');

    const confirm = await prompt(rl, 'Proceed with these settings? (yes/no)', {
      defaultValue: 'yes',
    });

    if (confirm.toLowerCase() !== 'yes' && confirm.toLowerCase() !== 'y') {
      console.log('\nOperation cancelled.');
      closeIfOwned();
      return;
    }

    // Mainnet write operations require a second, explicit typed confirmation.
    if (options['network'] === 'mainnet') {
      const mainnetConfirm = await prompt(
        rl,
        'MAINNET write operation — type "confirm" to continue',
        {
          description: 'This will submit a real transaction on Stellar mainnet',
          validate: (value) =>
            value === 'confirm' ? null : 'Type "confirm" exactly to run on mainnet',
        }
      );
      if (mainnetConfirm !== 'confirm') {
        console.log('\nOperation cancelled.');
        closeIfOwned();
        return;
      }
      options[MAINNET_CONFIRM_FLAG] = 'true';
    }

    // Convert options map back to flat arg array for the existing runners
    const argArray = Object.entries(options).flatMap(([k, v]) =>
      v === 'true' ? [`--${k}`] : [`--${k}`, v]
    );

    closeIfOwned();

    if (command === 'create-pool') {
      await runCreatePool(argArray);
    } else {
      await runLiquidate(argArray);
    }
  } catch (err) {
    closeIfOwned();
    throw err;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// create-pool command
// ─────────────────────────────────────────────────────────────────────────────

async function runCreatePool(args: string[], deps: CliDeps = {}): Promise<void> {
async function runCreatePool(
  args: string[],
  deps: CliDeps = {}
): Promise<TransactionIdentifierOutput | undefined> {
  if (args.includes('--help') || args.includes('-h')) {
    printCreatePoolHelp();
    return undefined;
  }

  const options = parseArgs(args);
  const required = ['asset-a', 'asset-b', 'amount-a', 'amount-b'];
  for (const req of required) {
    if (!options[req]) {
      if (!jsonMode) printCreatePoolHelp();
      throw new CliValidationError(`Missing required option --${req}`);
    }
  }

  const secret = resolveSecretValue(options, deps.env);
  if (!secret) {
    printCreatePoolHelp();
    throw new Error('Missing signing secret: provide --secret, --secret-env, or an env: reference');
  }

  const assetAStr = options['asset-a'];
  const assetBStr = options['asset-b'];
  const amountA = options['amount-a'];
  const amountB = options['amount-b'];
  const feeStr = options['fee'] || '30';
  const networkName = options['network'] || 'testnet';
  const slippageStr = options['slippage'] || '0.01';
  const dryRun = options['dry-run'] === 'true';

  if (validators.positiveNumber(amountA) || validators.positiveNumber(amountB)) {
    throw new CliValidationError('Amounts must be positive numbers');
  }
  if (validators.feeBasicPoints(feeStr)) {
    throw new CliValidationError('Fee must be a whole number between 1 and 10000 basis points');
  }
  if (validators.slippage(slippageStr)) {
    throw new CliValidationError('Slippage must be between 0 and 1');
  }

  const fee = parseInt(feeStr, 10);
  const slippage = parseFloat(slippageStr);

  const networkConfig = STELLAR_NETWORKS[networkName];
  if (!networkConfig) {
    throw new CliValidationError(`Unsupported network: "${networkName}". Supported: testnet, mainnet, futurenet, standalone`);
  }

  const horizonUrl = options['horizon-url'] || networkConfig.horizonUrl;
  console.log(`Connecting to Stellar network: ${networkName} via ${horizonUrl}...`);
  const server = deps.createHorizonServer
    ? deps.createHorizonServer(horizonUrl)
    : new Horizon.Server(horizonUrl);
  logInfo(`Connecting to Stellar network: ${networkName} via ${horizonUrl}...`);
  let server: Pick<Horizon.Server, 'loadAccount' | 'submitTransaction'>;
  try {
    server = deps.createHorizonServer
      ? deps.createHorizonServer(horizonUrl)
      : new Horizon.Server(horizonUrl);
  } catch (error) {
    throw new CliValidationError(`Invalid --horizon-url "${horizonUrl}": ${cliErrorMessage(error)}`);
  }

  let depositorKeypair: Keypair;
  try {
    depositorKeypair = Keypair.fromSecret(secret);
  } catch (error) {
    throw new CliValidationError(`Invalid --secret key: ${cliErrorMessage(error)}`);
  }
  const depositorAddress = depositorKeypair.publicKey();
  logInfo(`Depositor Account: ${depositorAddress}`);

  const assetA = parseAsset(assetAStr);
  const assetB = parseAsset(assetBStr);

  await requireMainnetConfirmation('create-pool', networkName, options, deps);

  // Sort assets lexicographically
  let sortedAssetA = assetA;
  let sortedAssetB = assetB;
  let sortedAmountA = amountA;
  let sortedAmountB = amountB;

  if (compareAssets(assetA, assetB) > 0) {
    logInfo('Swapping assets lexicographically (Asset A must be lexicographically smaller than Asset B in Stellar LP)...');
    sortedAssetA = assetB;
    sortedAssetB = assetA;
    sortedAmountA = amountB;
    sortedAmountB = amountA;
  }

  // Get liquidity pool details
  const lpAsset = new LiquidityPoolAsset(sortedAssetA, sortedAssetB, fee);
  let poolId = '';
  try {
    const { getLiquidityPoolId } = require('stellar-sdk');
    poolId = getLiquidityPoolId('constant_product', {
      assetA: sortedAssetA,
      assetB: sortedAssetB,
      fee
    }).toString('hex');
  } catch (e) {
    poolId = (lpAsset as any).getLiquidityPoolId?.() || (lpAsset as any).poolId || '';
  }
  logInfo(`Liquidity Pool ID: ${poolId}`);

  // Load account to check balance and trustlines
  logInfo('Fetching account details...');
  let account;
  try {
    account = await server.loadAccount(depositorAddress);
  } catch (error) {
    throw new CliNetworkError(`Failed to load account ${depositorAddress}: ${cliErrorMessage(error)}`);
  }

  // Check trustlines
  const hasTrustline = (asset: Asset) => {
    if (asset.isNative()) return true;
    return account.balances.some((b: any) =>
      b.asset_code === asset.getCode() && b.asset_issuer === asset.getIssuer()
    );
  };

  const hasPoolTrustline = (pid: string) => {
    return account.balances.some((b: any) =>
      b.asset_type === 'liquidity_pool_shares' && b.liquidity_pool_id === pid
    );
  };

  const networkPassphrase = networkConfig.passphrase;
  const txBuilder = new TransactionBuilder(account, {
    fee: '100',
    networkPassphrase
  });

  let operationsAdded = 0;

  // Add trustlines if missing
  if (!hasTrustline(sortedAssetA)) {
    logInfo(`Adding trustline for asset: ${sortedAssetA.getCode()}:${sortedAssetA.getIssuer()}...`);
    txBuilder.addOperation(Operation.changeTrust({ asset: sortedAssetA }));
    operationsAdded++;
  }

  if (!hasTrustline(sortedAssetB)) {
    logInfo(`Adding trustline for asset: ${sortedAssetB.getCode()}:${sortedAssetB.getIssuer()}...`);
    txBuilder.addOperation(Operation.changeTrust({ asset: sortedAssetB }));
    operationsAdded++;
  }

  if (!hasPoolTrustline(poolId)) {
    logInfo(`Adding trustline for pool shares: ${poolId}...`);
    txBuilder.addOperation(Operation.changeTrust({ asset: lpAsset }));
    operationsAdded++;
  }

  // Calculate slippage-adjusted price bounds
  const ratio = parseFloat(sortedAmountA) / parseFloat(sortedAmountB);
  const minPrice = (ratio * (1 - slippage)).toFixed(7);
  const maxPrice = (ratio * (1 + slippage)).toFixed(7);

  logInfo(`Depositing assets into pool:`);
  logInfo(`  Asset A Amount: ${sortedAmountA}`);
  logInfo(`  Asset B Amount: ${sortedAmountB}`);
  logInfo(`  Min Price Ratio: ${minPrice}`);
  logInfo(`  Max Price Ratio: ${maxPrice}`);

  txBuilder.addOperation(
    Operation.liquidityPoolDeposit({
      liquidityPoolId: poolId,
      maxAmountA: sortedAmountA,
      maxAmountB: sortedAmountB,
      minPrice,
      maxPrice
    })
  );
  operationsAdded++;

  txBuilder.setTimeout(30);
  const tx = txBuilder.build();

  if (dryRun) {
    logInfo(
      `(dry run) Transaction with ${operationsAdded} operations was built but not signed or submitted.`
    );
    return {
      ok: true,
      command: 'create-pool',
      network: networkName,
      hash: null,
      ledger: null,
      skipped: true,
      dryRun: true,
      poolId,
    };
  }

  tx.sign(depositorKeypair);

  logInfo(`Submitting transaction with ${operationsAdded} operations to network...`);
  let response;
  try {
    response = await server.submitTransaction(tx);
  } catch (error) {
    throw new CliNetworkError(`Failed to submit transaction: ${cliErrorMessage(error)}`);
  }
  logInfo('Transaction submitted successfully!');
  logInfo(`Hash: ${response.hash}`);
  logInfo(`Ledger: ${(response as any).ledger}`);

  return {
    ok: true,
    command: 'create-pool',
    network: networkName,
    hash: response.hash,
    ledger: normalizeLedger((response as any).ledger),
    poolId,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// liquidate command
// ─────────────────────────────────────────────────────────────────────────────

async function runLiquidate(args: string[], deps: CliDeps = {}): Promise<void> {
async function runLiquidate(
  args: string[],
  deps: CliDeps = {}
): Promise<TransactionIdentifierOutput | undefined> {
  if (args.includes('--help') || args.includes('-h')) {
    printLiquidateHelp();
    return undefined;
  }

  const options = parseArgs(args);
  const required = ['asset-id', 'custody-validator', 'evidence-hash'];
  for (const req of required) {
    if (!options[req]) {
      if (!jsonMode) printLiquidateHelp();
      throw new CliValidationError(`Missing required option --${req}`);
    }
  }

  const secret = resolveSecretValue(options, deps.env);
  if (!secret) {
    printLiquidateHelp();
    throw new Error('Missing signing secret: provide --secret, --secret-env, or an env: reference');
  }

  const assetId = options['asset-id'];
  const custodyValidatorId = options['custody-validator'];
  const reason = options['reason'] || 'undercollateralized';
  const evidenceHash = options['evidence-hash'];
  const networkName = options['network'] || 'testnet';
  const force = options['force'] === 'true';
  const dryRun = options['dry-run'] === 'true';

  if (validators.contractAddress(assetId)) {
    throw new CliValidationError(`Invalid --asset-id: ${validators.contractAddress(assetId)}`);
  }
  if (validators.contractAddress(custodyValidatorId)) {
    throw new CliValidationError(`Invalid --custody-validator: ${validators.contractAddress(custodyValidatorId)}`);
  }

  // Validate evidence hash format
  if (!/^[0-9a-fA-F]{64}$/.test(evidenceHash)) {
    throw new CliValidationError('--evidence-hash must be a 64-character hex string (32 bytes).');
  }

  const networkConfig = STELLAR_NETWORKS[networkName];
  if (!networkConfig) {
    throw new CliValidationError(`Unsupported network: "${networkName}". Supported: testnet, mainnet, futurenet, standalone`);
  }

  const horizonUrl = options['horizon-url'] || networkConfig.horizonUrl;
  logInfo(`Connecting to Stellar network: ${networkName} via ${horizonUrl}...`);

  let adminKeypair: Keypair;
  try {
    adminKeypair = Keypair.fromSecret(secret);
  } catch (error) {
    throw new CliValidationError(`Invalid --secret key: ${cliErrorMessage(error)}`);
  }
  logInfo(`Admin Account: ${adminKeypair.publicKey()}`);
  logInfo(`Asset ID: ${assetId}`);
  logInfo(`Custody Validator: ${custodyValidatorId}`);

  await requireMainnetConfirmation('liquidate', networkName, options, deps);

  // Instantiate CustodyClient
  const custodyClient = deps.createCustodyClient
    ? deps.createCustodyClient(custodyValidatorId, horizonUrl, networkConfig.passphrase)
    : new CustodyClient(
        custodyValidatorId,
        horizonUrl,
        networkConfig.passphrase
      );

  // Check collateralization unless --force is set
  if (!force) {
    logInfo('\nChecking collateralization status...');
    try {
      const backingStatus = await custodyClient.verifyAssetBacking(assetId);

      if (backingStatus.isValid) {
        logInfo('✅ Asset is currently fully backed by valid custody attestation.');
        logInfo('   Use --force to liquidate anyway.');
        return {
          ok: true,
          command: 'liquidate',
          network: networkName,
          hash: null,
          ledger: null,
          skipped: true,
          ...(dryRun ? { dryRun: true } : {}),
          assetId,
          custodyValidator: custodyValidatorId,
        };
      }

      // Describe why the position is undercollateralized
      if (backingStatus.alerts.length > 0) {
        logInfo(`⚠️  Custody alerts detected:`);
        for (const alert of backingStatus.alerts) {
          logInfo(`    - ${alert}`);
        }
      }

      if (!backingStatus.latestAttestation) {
        logInfo('⚠️  No valid attestation found — asset has no confirmed collateral backing.');
      } else {
        const expiredAt = new Date(backingStatus.latestAttestation.expiresAt);
        logInfo(`⚠️  Latest attestation expired at: ${expiredAt.toISOString()}`);
        logInfo(`   Insurance status: ${backingStatus.insuranceStatus}`);
      }

      logInfo('\n🔴 Position is undercollateralized. Proceeding with liquidation...');
    } catch (err: unknown) {
      console.warn(`Warning: Could not verify collateral on-chain (${cliErrorMessage(err)}). Proceeding with liquidation as requested...`);
    }
  } else {
    logInfo('⚡ --force flag set. Skipping collateralization check...');
  }

  if (dryRun) {
    logInfo('\n(dry run) Would trigger insurance claim; no transaction was submitted.');
    return {
      ok: true,
      command: 'liquidate',
      network: networkName,
      hash: null,
      ledger: null,
      skipped: true,
      dryRun: true,
      assetId,
      custodyValidator: custodyValidatorId,
    };
  }

  // Trigger the insurance claim / liquidation
  logInfo(`\nTriggering insurance claim on Custody Validator...`);
  logInfo(`  Reason: ${reason}`);
  logInfo(`  Evidence Hash: ${evidenceHash}`);

  let result;
  try {
    result = await custodyClient.triggerInsuranceClaim(
      adminKeypair,
      assetId,
      reason,
      evidenceHash
    );
  } catch (error) {
    throw new CliNetworkError(`Failed to trigger insurance claim: ${cliErrorMessage(error)}`);
  }

  logInfo('\n✅ Liquidation triggered successfully!');
  logInfo(`   Transaction Hash: ${result.hash}`);
  logInfo(`   Ledger: ${(result as any).ledger ?? 'pending'}`);
  logInfo('\nThe custody contract has emitted an "insurance_claim_triggered" event.');
  logInfo('The insurance provider will now process the claim and compensate token holders.');

  return {
    ok: true,
    command: 'liquidate',
    network: networkName,
    hash: result.hash,
    ledger: normalizeLedger((result as any).ledger),
    assetId,
    custodyValidator: custodyValidatorId,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// verify-contracts command
// ─────────────────────────────────────────────────────────────────────────────

/** Contract name -> environment variable that holds its configured address. */
export const CONTRACT_ADDRESS_ENV_VARS: Record<string, string> = {
  ASSET_FACTORY: 'ASSET_FACTORY_ADDRESS',
  COMPLIANCE_REGISTRY: 'COMPLIANCE_REGISTRY_ADDRESS',
  DIVIDEND_DISTRIBUTOR: 'DIVIDEND_DISTRIBUTOR_ADDRESS',
  SECONDARY_MARKET: 'SECONDARY_MARKET_ADDRESS',
  CUSTODY_VALIDATOR: 'CUSTODY_VALIDATOR_ADDRESS',
  RWA_TOKEN: 'RWA_TOKEN_ADDRESS',
};

export interface ContractAddressCheck {
  contract: string;
  envVar: string;
  address: string | null;
  valid: boolean;
  error?: string;
}

export interface VerifyContractsResult {
  network: string;
  source: string;
  valid: boolean;
  contracts: ContractAddressCheck[];
}

/**
 * Parse a `.env`-style or JSON file of contract addresses into a flat map
 * keyed by environment variable name. Returns a validation error for
 * malformed content instead of throwing.
 */
export function parseContractAddressFile(content: string): Record<string, string> {
  const trimmed = content.trim();
  if (trimmed === '') {
    throw new CliValidationError('Contract address file is empty');
  }

  const out: Record<string, string> = {};
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      throw new CliValidationError(`Invalid JSON contract address file: ${cliErrorMessage(error)}`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new CliValidationError('Contract address JSON file must be an object of contract names to addresses');
    }
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') out[key.trim()] = value.trim();
    }
    return out;
  }

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    const normalized = line.startsWith('export ') ? line.slice('export '.length).trim() : line;
    const eq = normalized.indexOf('=');
    if (eq <= 0) {
      throw new CliValidationError(`Invalid line in contract address file: "${rawLine}"`);
    }
    const key = normalized.slice(0, eq).trim();
    let value = normalized.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

/** Look up a configured address by env var name or by contract name. */
function readConfiguredAddress(entries: Record<string, string | undefined>, contract: string, envVar: string): string | undefined {
  const direct = entries[envVar];
  if (typeof direct === 'string' && direct.trim() !== '') return direct.trim();
  const byName = entries[contract];
  if (typeof byName === 'string' && byName.trim() !== '') return byName.trim();
  return undefined;
}

/**
 * Check every configured contract address. Pure: no network calls and no
 * state changes. Missing or malformed addresses make `valid` false.
 */
export function verifyConfiguredContractAddresses(
  entries: Record<string, string | undefined>,
  network: string,
  source: string
): VerifyContractsResult {
  const contracts: ContractAddressCheck[] = Object.entries(CONTRACT_ADDRESS_ENV_VARS).map(
    ([contract, envVar]) => {
      const address = readConfiguredAddress(entries, contract, envVar);
      if (!address) {
        return { contract, envVar, address: null, valid: false, error: 'missing address' };
      }
      const invalid = validators.contractAddress(address);
      return {
        contract,
        envVar,
        address,
        valid: invalid === null,
        ...(invalid ? { error: invalid } : {}),
      };
    }
  );
  return { network, source, valid: contracts.every((c) => c.valid), contracts };
}

function printVerifyContractsHelp() {
  console.log(`
Stellar RWA Suite CLI - Verify Configured Contract Addresses

Reads the configured contract addresses and checks that each one is a valid
56-character uppercase Stellar address. Read-only: no network call is made
and no state is changed. Exits 2 when any address is missing or invalid.

Usage:
  node dist/cli.js verify-contracts [options]

Options:
  --network <network>    Stellar network: testnet, mainnet, futurenet, standalone (default: testnet)
  --env-file <file>      Read KEY=VALUE lines from this file (e.g. .env.testnet)
  --addresses <file>     Read addresses from this .env or JSON file (alias of --env-file)
  --json                 Emit one JSON object with the verification report
  --help, -h             Show this help message

Without --env-file/--addresses, addresses are read from process.env:
  ASSET_FACTORY_ADDRESS, COMPLIANCE_REGISTRY_ADDRESS,
  DIVIDEND_DISTRIBUTOR_ADDRESS, SECONDARY_MARKET_ADDRESS,
  CUSTODY_VALIDATOR_ADDRESS, RWA_TOKEN_ADDRESS
`);
}

async function runVerifyContracts(
  args: string[]
): Promise<VerifyContractsOutput | undefined> {
  if (args.includes('--help') || args.includes('-h')) {
    printVerifyContractsHelp();
    return undefined;
  }

  const options = parseArgs(args);
  const networkName = options['network'] || 'testnet';
  if (!STELLAR_NETWORKS[networkName]) {
    throw new CliValidationError(`Unsupported network: "${networkName}". Supported: testnet, mainnet, futurenet, standalone`);
  }

  const file = options['env-file'] || options['addresses'];
  let entries: Record<string, string | undefined>;
  let source = 'process.env';

  if (file !== undefined) {
    if (file === 'true' || file.trim() === '') {
      throw new CliValidationError('Missing file path for --env-file/--addresses');
    }
    const fs = require('fs');
    const path = require('path');
    const resolved = path.resolve(process.cwd(), file);
    let content: string;
    try {
      content = fs.readFileSync(resolved, 'utf8');
    } catch (error) {
      throw new CliValidationError(`Cannot read contract address file "${file}": ${cliErrorMessage(error)}`);
    }
    entries = parseContractAddressFile(content);
    source = file;
  } else {
    entries = process.env;
  }

  const result = verifyConfiguredContractAddresses(entries, networkName, source);

  if (!jsonMode) {
    console.log(`\nContract address verification (${result.network})`);
    console.log(`Source: ${result.source}\n`);
    for (const check of result.contracts) {
      if (check.valid) {
        console.log(`  ✅ ${check.contract} (${check.envVar}): ${check.address}`);
      } else {
        console.log(`  ❌ ${check.contract} (${check.envVar}): ${check.address ?? 'missing'} — ${check.error}`);
      }
    }
  }

  const invalidCount = result.contracts.filter((c) => !c.valid).length;
  if (!result.valid) {
    if (!jsonMode) console.log('');
    throw new CliValidationError(
      `${invalidCount} of ${result.contracts.length} configured contract address(es) are missing or invalid`
    );
  }

  if (!jsonMode) {
    console.log(`\n✅ All ${result.contracts.length} configured contract addresses are valid.`);
  }
  return { ok: true, command: 'verify-contracts', ...result };
}

// ─────────────────────────────────────────────────────────────────────────────
// Main entry point
// ─────────────────────────────────────────────────────────────────────────────

export async function runCli(
  argv: string[] = process.argv.slice(2),
  deps: CliDeps = {}
) {
/**
 * Runs the CLI and resolves to the exit code the process should use.
 *
 * Exit codes: 0 success, 1 unexpected, 2 validation, 4 network failure.
 * Kept as a return value (instead of calling process.exit internally) so the
 * behavior can be tested without terminating the test runner.
 */
export async function runCli(
  argv: string[] = process.argv.slice(2),
  deps: CliDeps = {}
): Promise<number> {
  const args = argv;

  // Interactive mode
  if (args.includes('--interactive') || args.includes('-i')) {
    try {
      await runInteractive();
      return 0;
    } catch (error) {
      const exitCode = error instanceof CliError ? error.exitCode : 1;
      console.error(`\n❌ Error [${exitCode}]: ${cliErrorMessage(error)}`);
      return exitCode;
    }
  }

  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    printHelp();
    return 0;
  }

  const command = args[0];
  const commandArgs = args.slice(1);
  const wantsJson = args.includes('--json');

  try {
    let txResult: TransactionIdentifierOutput | undefined;
    let readResult: GenerateTypesOutput | VerifyContractsOutput | undefined;

    if (command === 'create-pool') {
      await runCreatePool(commandArgs, deps);
    } else if (command === 'liquidate') {
      await runLiquidate(commandArgs, deps);
      jsonMode = wantsJson;
      txResult = await runCreatePool(commandArgs, deps);
    } else if (command === 'liquidate') {
      jsonMode = wantsJson;
      txResult = await runLiquidate(commandArgs, deps);
    } else if (command === 'generate-types') {
      jsonMode = wantsJson;
      readResult = await runGenerateTypes(commandArgs);
    } else if (command === 'verify-contracts') {
      jsonMode = wantsJson;
      readResult = await runVerifyContracts(commandArgs);
    } else {
      if (!wantsJson) printHelp();
      throw new CliValidationError(`Unknown command: "${command}".`);
    }

    if (wantsJson && txResult) {
      console.log(JSON.stringify(txResult));
    } else if (wantsJson && readResult) {
      console.log(JSON.stringify(readResult));
    }
    return 0;
  } catch (error) {
    const exitCode = error instanceof CliError ? error.exitCode : 1;
    const message = cliErrorMessage(error);
    if (wantsJson) {
      const payload: CliStructuredErrorOutput = { ok: false, exitCode, error: message };
      console.error(JSON.stringify(payload));
    } else {
      console.error(`\n❌ Error [${exitCode}]: ${message}`);
    }
    return exitCode;
  } finally {
    jsonMode = false;
  }
}

if (require.main === module) {
  runCli().then((code) => {
    process.exit(code);
  });
}
