/**
 * Regression tests for the explicit mainnet confirmation guard on write
 * commands (issue #413).
 *
 * Mainnet create-pool and liquidate must not touch the network or submit a
 * transaction without explicit confirmation: `--confirm-mainnet`, the
 * injected `confirmMainnet` seam, or a typed terminal confirmation.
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

import * as readline from 'readline';
import { CustodyClient } from '../custody';
import { CliDeps, runCli, runInteractive } from '../cli';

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
    network: 'mainnet',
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
    network: 'mainnet',
    ...overrides,
  };
  return ['liquidate', ...Object.entries(base).flatMap(([k, v]) => [`--${k}`, v])];
}

function createMockRl(answers: string[]): readline.Interface {
  const queue = [...answers];
  return {
    question: jest.fn((_q: string, cb: (answer: string) => void) => {
      setImmediate(() => cb(queue.shift() ?? ''));
    }),
    close: jest.fn(),
  } as unknown as readline.Interface;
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

describe('mainnet confirmation guard', () => {
  it('rejects create-pool on mainnet without confirmation and never touches the network', async () => {
    const code = await runCli(createPoolArgs(), horizonDeps);

    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('mainnet');
    expect(errorLines.join('\n')).toContain('confirm');
    expect(mockLoadAccount).not.toHaveBeenCalled();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('rejects liquidate on mainnet without confirmation and never triggers a claim', async () => {
    const code = await runCli(liquidateArgs(), horizonDeps);

    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('mainnet');
    expect(CustodyClient).not.toHaveBeenCalled();
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('allows create-pool on mainnet with --confirm-mainnet', async () => {
    const code = await runCli([...createPoolArgs(), '--confirm-mainnet'], horizonDeps);

    expect(code).toBe(0);
    expect(mockLoadAccount).toHaveBeenCalledTimes(1);
    expect(mockSubmitTransaction).toHaveBeenCalledTimes(1);
  });

  it('allows liquidate on mainnet with --confirm-mainnet', async () => {
    const code = await runCli([...liquidateArgs(), '--confirm-mainnet']);

    expect(code).toBe(0);
    expect(CustodyClient).toHaveBeenCalledTimes(1);
    expect(mockTriggerInsuranceClaim).toHaveBeenCalledTimes(1);
  });

  it('does not require confirmation on testnet', async () => {
    const code = await runCli(createPoolArgs({ network: 'testnet' }), horizonDeps);
    expect(code).toBe(0);
    expect(mockSubmitTransaction).toHaveBeenCalledTimes(1);
  });

  it('rejects when the confirmation seam returns false', async () => {
    const confirmMainnet = jest.fn().mockResolvedValue(false);
    const code = await runCli(createPoolArgs(), {
      ...horizonDeps,
      confirmMainnet,
    });

    expect(code).toBe(2);
    expect(confirmMainnet).toHaveBeenCalledWith('create-pool', 'mainnet');
    expect(mockLoadAccount).not.toHaveBeenCalled();
    expect(mockSubmitTransaction).not.toHaveBeenCalled();
  });

  it('proceeds when the confirmation seam returns true', async () => {
    const confirmMainnet = jest.fn().mockResolvedValue(true);
    const code = await runCli(liquidateArgs(), { confirmMainnet });

    expect(code).toBe(0);
    expect(confirmMainnet).toHaveBeenCalledWith('liquidate', 'mainnet');
    expect(mockTriggerInsuranceClaim).toHaveBeenCalledTimes(1);
  });

  it('does not call the confirmation seam when --confirm-mainnet is present', async () => {
    const confirmMainnet = jest.fn().mockResolvedValue(false);
    const code = await runCli([...createPoolArgs(), '--confirm-mainnet'], {
      ...horizonDeps,
      confirmMainnet,
    });

    expect(code).toBe(0);
    expect(confirmMainnet).not.toHaveBeenCalled();
  });

  it('keeps structured --json error output for an unconfirmed mainnet run', async () => {
    const code = await runCli([...liquidateArgs(), '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    // Progress logs go to stderr too; the structured error is the last line.
    expect(JSON.parse(errorLines[errorLines.length - 1])).toMatchObject({
      ok: false,
      exitCode: 2,
    });
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('keeps --json success output for a confirmed mainnet run', async () => {
    const code = await runCli(
      [...createPoolArgs(), '--confirm-mainnet', '--json'],
      horizonDeps
    );

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    expect(JSON.parse(logLines[0])).toMatchObject({
      ok: true,
      command: 'create-pool',
      network: 'mainnet',
      hash: 'tx-hash',
    });
  });
});

describe('interactive mainnet confirmation', () => {
  it('asks for a typed confirmation on mainnet and proceeds only after "confirm"', async () => {
    const rl = createMockRl([
      '1', // create-pool
      'mainnet',
      SECRET,
      'XLM',
      `USDC:${ADDRESS}`,
      '100',
      '200',
      '30',
      '0.01',
      'yes', // proceed with settings
      'confirm', // explicit mainnet confirmation
    ]);

    await expect(runInteractive(rl)).resolves.toBeUndefined();
  });

  it('re-prompts until "confirm" is typed for mainnet', async () => {
    const rl = createMockRl([
      '1',
      'mainnet',
      SECRET,
      'XLM',
      `USDC:${ADDRESS}`,
      '100',
      '200',
      '30',
      '0.01',
      'yes',
      'yes', // rejected: not the exact confirmation word
      'confirm',
    ]);

    await expect(runInteractive(rl)).resolves.toBeUndefined();
    // One extra prompt for the rejected confirmation attempt.
    expect((rl.question as jest.Mock).mock.calls.length).toBe(12);
  });
});
