/**
 * Regression tests for CLI dry-run mode on write commands (issue #412).
 *
 * `--dry-run` validates inputs and runs read-only checks, then stops before
 * signing, submitting or triggering a claim. Output reports hash/ledger null,
 * skipped true and dryRun true. Nothing is mutated on failure or dry run.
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

import { CustodyClient } from '../custody';
import { CliDeps, runCli } from '../cli';

const SECRET = 'SABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const ADDRESS = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const HASH = 'a'.repeat(64);

const horizonDeps: CliDeps = {
  createHorizonServer: () => ({
    loadAccount: mockLoadAccount,
    submitTransaction: mockSubmitTransaction,
  }),
};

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

describe('create-pool --dry-run', () => {
  it('builds but does not submit, and emits structured dry-run identifiers', async () => {
    const code = await runCli([...createPoolArgs(), '--dry-run', '--json'], horizonDeps);

    expect(code).toBe(0);
    expect(mockLoadAccount).toHaveBeenCalledTimes(1);
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
    expect(logLines).toHaveLength(1);
    const parsed = JSON.parse(logLines[0]);
    expect(parsed).toMatchObject({
      ok: true,
      command: 'create-pool',
      network: 'testnet',
      hash: null,
      ledger: null,
      skipped: true,
      dryRun: true,
    });
    expect(typeof parsed.poolId).toBe('string');
  });

  it('does not print JSON on stdout in human-readable mode', async () => {
    const code = await runCli([...createPoolArgs(), '--dry-run'], horizonDeps);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain('(dry run)');
    expect(logLines.some((line) => line.startsWith('{'))).toBe(false);
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('still rejects invalid input with exit 2 and no network call', async () => {
    const code = await runCli(
      [...createPoolArgs({ 'amount-a': '-1' }), '--dry-run'],
      horizonDeps
    );

    expect(code).toBe(2);
    expect(mockLoadAccount).not.toHaveBeenCalled();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('keeps normal create-pool submission when --dry-run is absent', async () => {
    const code = await runCli(createPoolArgs(), horizonDeps);

    expect(code).toBe(0);
    expect(mockSubmitTransaction).toHaveBeenCalledTimes(1);
  });
});

describe('liquidate --dry-run', () => {
  it('does not trigger the insurance claim and emits structured dry-run identifiers', async () => {
    const code = await runCli([...liquidateArgs(), '--dry-run', '--json']);

    expect(code).toBe(0);
    expect(CustodyClient).toHaveBeenCalledTimes(1);
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
    expect(logLines).toHaveLength(1);
    expect(JSON.parse(logLines[0])).toEqual({
      ok: true,
      command: 'liquidate',
      network: 'testnet',
      hash: null,
      ledger: null,
      skipped: true,
      dryRun: true,
      assetId: ADDRESS,
      custodyValidator: ADDRESS,
    });
  });

  it('runs the read-only collateralization check when --force is absent', async () => {
    const args = liquidateArgs();
    const withoutForce = args.filter((a, i) => a !== '--force' && args[i - 1] !== '--force');

    const code = await runCli([...withoutForce, '--dry-run'], horizonDeps);

    expect(code).toBe(0);
    expect(mockVerifyAssetBacking).toHaveBeenCalledTimes(1);
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('marks a fully backed dry run as skipped with a dryRun flag', async () => {
    mockVerifyAssetBacking.mockResolvedValueOnce({
      isValid: true,
      alerts: [],
      latestAttestation: null,
      insuranceStatus: 'covered',
    });
    const args = liquidateArgs();
    const withoutForce = args.filter((a, i) => a !== '--force' && args[i - 1] !== '--force');

    const code = await runCli([...withoutForce, '--dry-run', '--json'], horizonDeps);

    expect(code).toBe(0);
    expect(JSON.parse(logLines[0])).toMatchObject({
      ok: true,
      hash: null,
      ledger: null,
      skipped: true,
      dryRun: true,
    });
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('still rejects invalid input with exit 2 and no claim', async () => {
    const code = await runCli([...liquidateArgs({ 'evidence-hash': 'abc' }), '--dry-run']);

    expect(code).toBe(2);
    expect(CustodyClient).not.toHaveBeenCalled();
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('keeps normal liquidation when --dry-run is absent', async () => {
    const code = await runCli(liquidateArgs());

    expect(code).toBe(0);
    expect(mockTriggerInsuranceClaim).toHaveBeenCalledTimes(1);
  });
});
