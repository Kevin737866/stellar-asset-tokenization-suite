/**
 * Regression tests for structured CLI output of transaction identifiers
 * (issue #415).
 *
 * With `--json`, create-pool and liquidate print exactly one JSON document to
 * stdout and route progress logs to stderr. Failures print a structured error
 * to stderr and keep the documented exit codes (2 validation, 4 network).
 */

const mockLoadAccount = jest.fn();
const mockSubmitTransaction = jest.fn();
const mockVerifyAssetBacking = jest.fn();
const mockTriggerInsuranceClaim = jest.fn();

jest.mock('../custody', () => ({
  CustodyClient: jest.fn().mockImplementation(() => ({
    verifyAssetBacking: mockVerifyAssetBacking,
    triggerInsuranceClaim: mockTriggerInsuranceClaim,
  })),
}));

jest.mock('../typeGenerator', () => ({
  runTypeGenerator: jest.fn(),
}));

import { CliDeps, runCli } from '../cli';

const horizonDeps: CliDeps = {
  createHorizonServer: () => ({
    loadAccount: mockLoadAccount,
    submitTransaction: mockSubmitTransaction,
  }),
};

const SECRET = 'SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const ADDRESS = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const HASH = 'a'.repeat(64);

function createPoolArgs(overrides: Record<string, string> = {}): string[] {
  const base: Record<string, string> = {
    'asset-a': 'XLM',
    'asset-b': `USDC:${ADDRESS}`,
    'amount-a': '100',
    'amount-b': '200',
    secret: SECRET,
    ...overrides,
  };
  return ['create-pool', ...Object.entries(base).flatMap(([k, v]) => [`--${k}`, v])];
}

function liquidateArgs(overrides: Record<string, string> = {}): string[] {
  const base: Record<string, string> = {
    'asset-id': ADDRESS,
    'custody-validator': ADDRESS,
    secret: SECRET,
    'evidence-hash': HASH,
    force: 'true',
    ...overrides,
  };
  return ['liquidate', ...Object.entries(base).flatMap(([k, v]) => [`--${k}`, v])];
}

let logLines: string[];
let errorLines: string[];

beforeAll(() => {
  jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logLines.push(args.join(' '));
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errorLines.push(args.join(' '));
  });
});

afterAll(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  logLines = [];
  errorLines = [];
  jest.clearAllMocks();
  mockVerifyAssetBacking.mockResolvedValue({
    isValid: false,
    alerts: [],
    latestAttestation: null,
    insuranceStatus: 'uncovered',
  });
  mockTriggerInsuranceClaim.mockResolvedValue({ hash: 'liquidation-hash' });
  mockLoadAccount.mockResolvedValue({
    accountId: () => ADDRESS,
    sequenceNumber: () => '1',
    incrementSequenceNumber: () => {},
    balances: [],
  });
  mockSubmitTransaction.mockResolvedValue({ hash: 'tx-hash', ledger: 42 });
});

describe('structured --json output for create-pool', () => {
  it('prints exactly one JSON document with the transaction identifiers', async () => {
    const code = await runCli([...createPoolArgs(), '--json'], horizonDeps);

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    const parsed = JSON.parse(logLines[0]);
    expect(parsed).toMatchObject({
      ok: true,
      command: 'create-pool',
      network: 'testnet',
      hash: 'tx-hash',
      ledger: 42,
    });
    expect(typeof parsed.poolId).toBe('string');
    expect(mockLoadAccount).toHaveBeenCalledTimes(1);
    expect(mockSubmitTransaction).toHaveBeenCalledTimes(1);
  });

  it('routes progress messages to stderr so stdout stays valid JSON', async () => {
    await runCli([...createPoolArgs(), '--json'], horizonDeps);

    expect(errorLines.join('\n')).toContain('Connecting to Stellar network');
    expect(() => JSON.parse(logLines[0])).not.toThrow();
  });

  it('keeps the human-readable output when --json is absent', async () => {
    const code = await runCli(createPoolArgs(), horizonDeps);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain('Hash: tx-hash');
    expect(logLines.some((line) => line.startsWith('{'))).toBe(false);
  });

  it('returns 2 and emits a structured error for invalid input without touching the network', async () => {
    const code = await runCli([...createPoolArgs({ 'amount-a': '-1' }), '--json'], horizonDeps);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    const parsed = JSON.parse(errorLines.join('\n'));
    expect(parsed.ok).toBe(false);
    expect(parsed.exitCode).toBe(2);
    expect(parsed.error).toContain('Amounts must be positive');
    expect(mockLoadAccount).not.toHaveBeenCalled();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('returns 2 and emits a structured error for missing required options', async () => {
    const code = await runCli(['create-pool', '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    const parsed = JSON.parse(errorLines.join('\n'));
    expect(parsed).toMatchObject({ ok: false, exitCode: 2 });
    expect(parsed.error).toContain('Missing required option');
  });

  it('returns 4 and emits a structured error when the network fails', async () => {
    mockLoadAccount.mockRejectedValueOnce(new Error('horizon unavailable'));

    const code = await runCli([...createPoolArgs(), '--json'], horizonDeps);

    expect(code).toBe(4);
    expect(logLines).toHaveLength(0);
    // Progress logs go to stderr too; the structured error is the last line.
    const parsed = JSON.parse(errorLines[errorLines.length - 1]);
    expect(parsed).toMatchObject({ ok: false, exitCode: 4 });
    expect(parsed.error).toContain('horizon unavailable');
  });
});

describe('structured --json output for liquidate', () => {
  it('prints the liquidation transaction identifiers as JSON', async () => {
    const code = await runCli([...liquidateArgs(), '--json']);

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    const parsed = JSON.parse(logLines[0]);
    expect(parsed).toEqual({
      ok: true,
      command: 'liquidate',
      network: 'testnet',
      hash: 'liquidation-hash',
      ledger: null,
      assetId: ADDRESS,
      custodyValidator: ADDRESS,
    });
  });

  it('keeps a numeric ledger when the network reports one', async () => {
    mockTriggerInsuranceClaim.mockResolvedValueOnce({ hash: 'liquidation-hash', ledger: 7 });

    const code = await runCli([...liquidateArgs(), '--json']);

    expect(code).toBe(0);
    expect(JSON.parse(logLines[0]).ledger).toBe(7);
  });

  it('reports a skipped liquidation as structured JSON with a null hash', async () => {
    mockVerifyAssetBacking.mockResolvedValueOnce({
      isValid: true,
      alerts: [],
      latestAttestation: null,
      insuranceStatus: 'covered',
    });
    const args = liquidateArgs();
    const withoutForce = args.filter((a, i) => a !== '--force' && args[i - 1] !== '--force');

    const code = await runCli([...withoutForce, '--json']);

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    expect(JSON.parse(logLines[0])).toMatchObject({
      ok: true,
      command: 'liquidate',
      hash: null,
      ledger: null,
      skipped: true,
    });
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('returns 2 and emits a structured error for an invalid address', async () => {
    const code = await runCli([...liquidateArgs({ 'asset-id': 'short' }), '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 2 });
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('returns 4 and emits a structured error when the claim fails', async () => {
    mockTriggerInsuranceClaim.mockRejectedValueOnce(new Error('rpc unavailable'));

    const code = await runCli([...liquidateArgs(), '--json']);

    expect(code).toBe(4);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines[errorLines.length - 1])).toMatchObject({ ok: false, exitCode: 4 });
  });
});

describe('structured error output for unknown commands', () => {
  it('does not print help to stdout in --json mode', async () => {
    const code = await runCli(['bogus', '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 2 });
  });
});
