import {
  SDKCapability,
  getSdkCapabilities,
  querySdkCapability,
  supportsSdkCapability,
  SequenceNumberAllocator,
  TransactionTimeoutError,
  TransactionErrorState,
  TransactionError,
  InvalidParametersError,
  RWASDKErrorClass,
  ErrorCode,
  formatAmount,
  withTransactionTimeout,
  classifyTransactionRecovery,
  BatchTransactionBuilder,
  StellarRWASDK,
} from '../index';

const mockSendTransaction = jest.fn();
const mockGetAccount = jest.fn();
const mockSimulateTransaction = jest.fn();

jest.mock('@stellar/stellar-sdk', () => {
  class MockAddress {
    private readonly value: string;
    constructor(value: string) {
      this.value = value;
    }
    toString(): string {
      return this.value;
    }
  }

  const TransactionBuilder = jest.fn().mockImplementation((account: any) => ({
    account,
    addOperation() {
      return this;
    },
    setTimeout() {
      return this;
    },
    build() {
      return { built: true, account };
    },
  }));
  (TransactionBuilder as any).buildFeeBumpTransaction = jest.fn();

  return {
    Address: MockAddress,
    SorobanRpc: {
      Server: jest.fn().mockImplementation(() => ({
        getAccount: mockGetAccount,
        sendTransaction: mockSendTransaction,
        simulateTransaction: mockSimulateTransaction,
      })),
    },
    TransactionBuilder,
    Operation: {
      invokeContractFunction: jest.fn((op: any) => op),
    },
  };
});

import { Address } from '@stellar/stellar-sdk';

const SOURCE_A = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const SOURCE_B = 'GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const CONTRACT_ID = 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── Issue #396: capability and feature support query ────────────────────────

describe('SDK capability and feature support query', () => {
  it('returns a typed capability report covering the SDK features', () => {
    const report = getSdkCapabilities('testnet');

    expect(report.sdkVersion).toBeTruthy();
    expect(report.apiVersion).toBe(1);
    expect(report.network).toBe('testnet');
    expect(report.capabilities.length).toBeGreaterThan(0);
    expect(report.supported).toContain(SDKCapability.ASSET_FACTORY);
    expect(report.supported).toContain(SDKCapability.BATCH_TRANSACTIONS);
    expect(report.supported).toContain(SDKCapability.TRANSACTION_TIMEOUT_RECOVERY);
    expect(report.supported).toContain(SDKCapability.SEQUENCE_NUMBER_SERIALIZATION);
    expect(report.capabilities.every((c) => c.supported)).toBe(true);
  });

  it('queries one capability and rejects unknown or invalid identifiers', () => {
    const support = querySdkCapability(SDKCapability.FEE_BUMP);
    expect(support.supported).toBe(true);
    expect(support.capability).toBe(SDKCapability.FEE_BUMP);
    expect(typeof support.description).toBe('string');

    expect(supportsSdkCapability(SDKCapability.IDEMPOTENCY)).toBe(true);

    expect(() => querySdkCapability('not_a_capability')).toThrow(InvalidParametersError);
    expect(() => querySdkCapability('')).toThrow(InvalidParametersError);
    expect(() => supportsSdkCapability('nope')).toThrow(InvalidParametersError);
  });

  it('exposes the capability query on a configured SDK instance', () => {
    const sdk = Object.create(StellarRWASDK.prototype) as StellarRWASDK;
    (sdk as any).config = { stellar: { network: 'futurenet' } };

    const report = sdk.getCapabilities();
    expect(report.network).toBe('futurenet');
    expect(sdk.getCapability(SDKCapability.RWA_TOKEN).supported).toBe(true);
    expect(sdk.supportsCapability(SDKCapability.GAS_ESTIMATION)).toBe(true);
  });
});

// ─── Issue #402: serialize sequence-number allocation ────────────────────────

describe('SequenceNumberAllocator', () => {
  it('runs work for the same source strictly one task at a time in FIFO order', async () => {
    const allocator = new SequenceNumberAllocator();
    const events: string[] = [];
    let active = 0;
    let maxActive = 0;

    const task = (id: string) => async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push(`start:${id}`);
      await delay(10);
      events.push(`end:${id}`);
      active -= 1;
      return id;
    };

    const results = await Promise.all([
      allocator.runExclusive(SOURCE_A, task('1')),
      allocator.runExclusive(SOURCE_A, task('2')),
      allocator.runExclusive(SOURCE_A, task('3')),
    ]);

    expect(results).toEqual(['1', '2', '3']);
    expect(maxActive).toBe(1);
    expect(events).toEqual(['start:1', 'end:1', 'start:2', 'end:2', 'start:3', 'end:3']);
  });

  it('allows different sources to run concurrently', async () => {
    const allocator = new SequenceNumberAllocator();
    let active = 0;
    let maxActive = 0;

    const task = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await delay(15);
      active -= 1;
      return 'ok';
    };

    await Promise.all([
      allocator.runExclusive(SOURCE_A, task),
      allocator.runExclusive(SOURCE_B, task),
    ]);

    expect(maxActive).toBe(2);
  });

  it('releases the source queue when a task fails and rejects invalid sources', async () => {
    const allocator = new SequenceNumberAllocator();

    await expect(
      allocator.runExclusive(SOURCE_A, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    await expect(allocator.runExclusive(SOURCE_A, async () => 'next')).resolves.toBe('next');
    expect(allocator.isBusy(SOURCE_A)).toBe(false);

    await expect(allocator.runExclusive('not-an-address', async () => 'x')).rejects.toThrow(
      InvalidParametersError,
    );

    allocator.clear();
    expect(allocator.isBusy(SOURCE_A)).toBe(false);
  });
});

// ─── Issue #403: explicit transaction timeout and recovery states ────────────

describe('transaction timeout and recovery states', () => {
  it('resolves when the operation finishes before the timeout', async () => {
    await expect(
      withTransactionTimeout(async () => 'done', 50, { operation: 'test' }),
    ).resolves.toBe('done');
  });

  it('rejects with TransactionTimeoutError and a poll-status recovery state when submitted', async () => {
    const promise = withTransactionTimeout(
      () => delay(50).then(() => 'late'),
      10,
      { submitted: true, operation: 'submission' },
    );

    await expect(promise).rejects.toBeInstanceOf(TransactionTimeoutError);
    try {
      await promise;
    } catch (err) {
      const timeoutErr = err as TransactionTimeoutError;
      expect(timeoutErr).toBeInstanceOf(RWASDKErrorClass);
      expect(timeoutErr.code).toBe(ErrorCode.TIMEOUT);
      expect(timeoutErr.recovery.state).toBe(TransactionErrorState.TIMEOUT);
      expect(timeoutErr.recovery.timedOut).toBe(true);
      expect(timeoutErr.recovery.submitted).toBe(true);
      expect(timeoutErr.recovery.recoveryAction).toBe('poll_status');
      expect(timeoutErr.recovery.retryable).toBe(false);
      expect(timeoutErr.recovery.timeoutMs).toBe(10);
    }
  });

  it('marks unsubmitted timeouts as retryable and rejects invalid timeout values', async () => {
    try {
      await withTransactionTimeout(() => delay(30), 5);
      throw new Error('expected timeout');
    } catch (err) {
      const timeoutErr = err as TransactionTimeoutError;
      expect(timeoutErr).toBeInstanceOf(TransactionTimeoutError);
      expect(timeoutErr.recovery.submitted).toBe(false);
      expect(timeoutErr.recovery.retryable).toBe(true);
      expect(timeoutErr.recovery.recoveryAction).toBe('retry');
    }

    await expect(withTransactionTimeout(() => 'x', 0)).rejects.toThrow(InvalidParametersError);
    await expect(withTransactionTimeout(() => 'x', -5)).rejects.toThrow(InvalidParametersError);
    await expect(withTransactionTimeout(() => 'x', NaN)).rejects.toThrow(InvalidParametersError);
  });

  it('classifies simulation, rejection, and timeout failures explicitly', () => {
    const simulation = classifyTransactionRecovery(
      new TransactionError('Batch simulation failed: invalid args'),
      { submitted: false },
    );
    expect(simulation.state).toBe(TransactionErrorState.SIMULATION_FAILED);
    expect(simulation.recoveryAction).toBe('rebuild_and_retry');
    expect(simulation.submitted).toBe(false);

    const rejected = classifyTransactionRecovery(
      new TransactionError('Batch rejected by network: "tx_bad_seq"'),
      { submitted: false },
    );
    expect(rejected.state).toBe(TransactionErrorState.SUBMISSION_REJECTED);
    expect(rejected.recoveryAction).toBe('rebuild_and_retry');

    const timeout = new TransactionTimeoutError('timed out', {
      submitted: true,
      recoveryAction: 'poll_status',
    });
    expect(classifyTransactionRecovery(timeout).state).toBe(TransactionErrorState.TIMEOUT);
    expect(classifyTransactionRecovery(timeout).recoveryAction).toBe('poll_status');
  });

  describe('BatchTransactionBuilder integration', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      mockGetAccount.mockResolvedValue({
        accountId: () => SOURCE_A,
        sequenceNumber: () => '1',
      });
      mockSimulateTransaction.mockResolvedValue({ result: { retval: 'ok' }, cost: { cpuInsns: 100 } });
      mockSendTransaction.mockResolvedValue({ status: 'PENDING', hash: 'tx-hash-1' });
    });

    const makeBuilder = () => {
      const builder = new BatchTransactionBuilder(
        'https://soroban-testnet.stellar.org',
        'Test SDF Network ; September 2015',
      );
      builder.add({
        label: 'mint',
        contractId: CONTRACT_ID,
        functionName: 'mint',
        args: ['100'],
      });
      return builder;
    };

    it('serializes concurrent batch submissions for the same source account', async () => {
      const builder = makeBuilder();
      let active = 0;
      let maxActive = 0;
      mockGetAccount.mockImplementation(async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await delay(10);
        active -= 1;
        return { accountId: () => SOURCE_A, sequenceNumber: () => '1' };
      });

      const source = new Address(SOURCE_A);
      const [first, second] = await Promise.all([
        builder.submit(source, { skipSimulation: true }),
        builder.submit(source, { skipSimulation: true }),
      ]);

      expect(first.success).toBe(true);
      expect(second.success).toBe(true);
      expect(maxActive).toBe(1);
      expect(mockGetAccount).toHaveBeenCalledTimes(2);
    });

    it('rejects with TransactionTimeoutError when submission exceeds submissionTimeoutMs', async () => {
      const builder = makeBuilder();
      mockSendTransaction.mockImplementation(() => delay(50).then(() => ({ status: 'PENDING', hash: 'late' })));

      const source = new Address(SOURCE_A);
      await expect(
        builder.submit(source, { skipSimulation: true, submissionTimeoutMs: 10, idempotencyKey: 'timeout-key' }),
      ).rejects.toMatchObject({
        recovery: {
          state: TransactionErrorState.TIMEOUT,
          timedOut: true,
          submitted: true,
          recoveryAction: 'poll_status',
          timeoutMs: 10,
        },
      });

      // Failed submission leaves no partial state: the key can be reused.
      mockSendTransaction.mockResolvedValue({ status: 'PENDING', hash: 'retry-hash' });
      const retry = await builder.submit(source, {
        skipSimulation: true,
        submissionTimeoutMs: 100,
        idempotencyKey: 'timeout-key',
      });
      expect(retry.transactionHash).toBe('retry-hash');
    });

    it('attaches a recovery state to non-timeout submission failures', async () => {
      const builder = makeBuilder();
      mockSendTransaction.mockResolvedValue({ status: 'ERROR', errorResult: 'tx_bad_seq' });

      await expect(
        builder.submit(new Address(SOURCE_A), { skipSimulation: true }),
      ).rejects.toMatchObject({
        details: {
          recovery: {
            state: TransactionErrorState.SUBMISSION_REJECTED,
            recoveryAction: 'rebuild_and_retry',
          },
        },
      });
    });

    it('validates submissionTimeoutMs before any network access', async () => {
      const builder = makeBuilder();
      await expect(
        builder.submit(new Address(SOURCE_A), { skipSimulation: true, submissionTimeoutMs: 0 }),
      ).rejects.toThrow(InvalidParametersError);
      await expect(
        builder.submit(new Address(SOURCE_A), { skipSimulation: true, submissionTimeoutMs: Number.POSITIVE_INFINITY }),
      ).rejects.toThrow(InvalidParametersError);
      expect(mockGetAccount).not.toHaveBeenCalled();
    });
  });
});

// Keep a basic sanity check that unrelated helpers still work.
describe('sanity', () => {
  it('formatAmount still formats amounts', () => {
    expect(formatAmount('1000000000000000000', 18)).toBe('1');
  });
});
