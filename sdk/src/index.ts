// Main SDK exports
import { Address } from 'stellar-sdk';
import type { TransactionOptions } from './types';
import { AssetFactory } from './assetFactory';
import { TokenClient } from './tokenClient';
import { DividendClient } from './dividendClient';
import { MarketClient } from './marketClient';
import { ComplianceClient } from './complianceClient';
import { CustodyClient } from './custody';
import { CustodyMonitoring } from './custodyMonitoring';
import {
  InvalidParametersError,
  UnauthorizedError,
  RWASDKError,
  NetworkError,
  ContractError,
  TransactionError,
  HorizonError,
  parseHorizonError,
  describeHorizonError,
} from './errors';
import {
  DEFAULT_DECIMALS,
  DEFAULT_FEE_RATE,
  DEFAULT_TIMEOUT_SECONDS,
  STELLAR_NETWORKS,
} from './constants';
import { createLogger, Logger } from './logger';
import { validateAddress, validateAmount, validateNonEmptyString, validatePositiveInteger, validateServerUrl, validateContractId, validateBoolean, validateEnum, validateRange } from './validation';
import {
  GasEstimator,
  estimateGas,
  isWithinAccuracy,
  gasCostToString,
  type GasEstimate,
  type GasEstimationOptions,
  type OperationType,
  type EstimateParams
} from './gasEstimator';

// ─── All public types re-exported from the types module ───────────────────────
// This is the SINGLE re-export of every shared type. No other module should
// re-export from types.ts to prevent accidental circular paths.
import type {
  SimulationResult,
  SimulationEvent,
  StorageChange,
  SimulationOptions,
  BatchTransactionOperation,
  BatchTransactionResult,
} from './types';
export * from './types';

// ─── Custody module exports ───────────────────────────────────────────────────
export {
    CustodyClient,
    type CustodyAttestation,
    type CustodianRegistry,
    type DisputeRecord,
    type VerificationTypeConfig,
    type InsuranceIntegration,
    type CustodianProfile,
    type ProofData
} from './custody';

export {
    CustodyMonitoring,
    type CustodyAlert,
    type CustodianMetrics,
    type AssetDepreciationData,
    type InsuranceStatus,
    type MonitoringConfig
} from './custodyMonitoring';

// Error exports — selective to avoid re-exporting RWASDKError class under the
// same name as the RWASDKError interface that comes from `export * from './types'`.
// Consumers who need the class can use RWASDKErrorClass.
export {
  RWASDKError as RWASDKErrorClass,
  NetworkError,
  TransactionError,
  InsufficientBalanceError,
  ComplianceError,
  UnauthorizedError,
  InvalidParametersError,
  TimeoutError,
  ContractError,
  OracleError,
  AssetNotFoundError,
  OrderNotFoundError,
  DistributionNotFoundError,
  ProofNotFoundError,
  KYCNotVerifiedError,
  AssetFrozenError,
  TransferPausedError,
  CustodyError,
  VerificationFailedError,
  InsufficientBondError,
  HorizonError,
  parseHorizonError,
  describeHorizonError,
  getErrorInfo,
  contractErrorToCode,
  describeContractError,
  fromContractError,
  ERROR_DESCRIPTIONS,
  SUGGESTED_ACTIONS,
  type ErrorInfo,
} from './errors';

// ─── IdempotencyGuard (Duplicate-Submission Protection) ──────────────────────

/** Default TTL (5 minutes) for retaining completed idempotency records. */
const DEFAULT_IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;

/** Maximum allowed length for a caller-supplied idempotency key. */
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

/**
 * Extended transaction options supporting caller-supplied idempotency keys
 * to prevent duplicate transaction submissions.
 */
export interface IdempotentTransactionOptions extends TransactionOptions {
  /**
   * Caller-supplied idempotency key (1–128 non-whitespace characters).
   * Re-submitting the same operation from the same caller with the same key
   * returns the original result instead of submitting a duplicate transaction.
   */
  idempotencyKey?: string;
  /**
   * Optional TTL in milliseconds for retaining the idempotency record
   * (defaults to 5 minutes).
   */
  idempotencyTtlMs?: number;
}

/**
 * Stored record for an in-flight or completed idempotent submission.
 */
export interface IdempotencyRecord<T = unknown> {
  key: string;
  caller: string;
  fingerprint: string;
  status: 'in_flight' | 'completed';
  result?: T;
  promise?: Promise<T>;
  createdAt: number;
  expiresAt: number;
}

/**
 * Validates a caller-supplied idempotency key.
 *
 * @throws {InvalidParametersError} if the key is empty, non-string, exceeds
 *   {@link MAX_IDEMPOTENCY_KEY_LENGTH} characters, or contains control characters.
 */
function validateIdempotencyKey(key: string): string {
  if (typeof key !== 'string') {
    throw new InvalidParametersError('idempotencyKey must be a non-empty string');
  }
  const trimmed = key.trim();
  if (trimmed.length === 0) {
    throw new InvalidParametersError('idempotencyKey must be a non-empty string');
  }
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new InvalidParametersError(
      `idempotencyKey must not exceed ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`
    );
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) {
    throw new InvalidParametersError('idempotencyKey must not contain control characters');
  }
  return trimmed;
}

/**
 * Validates an optional idempotency TTL in milliseconds.
 *
 * @throws {InvalidParametersError} if provided and not a positive finite number.
 */
function validateIdempotencyTtl(ttlMs?: number): number {
  if (ttlMs === undefined) {
    return DEFAULT_IDEMPOTENCY_TTL_MS;
  }
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new InvalidParametersError('idempotencyTtlMs must be a positive finite number');
  }
  return ttlMs;
}

/**
 * In-memory guard that protects transaction submissions against duplicates
 * using a caller-supplied idempotency key.
 *
 * Semantics:
 * - **Caller binding**: Each key is bound to the submitting caller address.
 *   Another caller attempting to reuse an active key is rejected with
 *   {@link UnauthorizedError}.
 * - **Payload binding**: Each key is bound to an operation fingerprint.
 *   Reusing an active key with a different payload is rejected with
 *   {@link InvalidParametersError}.
 * - **In-flight deduplication**: Concurrent submissions with the same key,
 *   caller, and fingerprint share the single in-flight promise.
 * - **Failure rollback**: If the underlying submission throws, the in-flight
 *   record is removed so failed operations leave no partial state and can be
 *   safely retried.
 */
export class IdempotencyGuard {
  private readonly records: Map<string, IdempotencyRecord<any>> = new Map();
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs: number = DEFAULT_IDEMPOTENCY_TTL_MS) {
    this.defaultTtlMs = validateIdempotencyTtl(defaultTtlMs);
  }

  /**
   * Execute `executor` with duplicate-submission protection for `(key, caller, fingerprint)`.
   */
  async execute<T>(
    key: string,
    caller: string,
    fingerprint: string,
    executor: () => Promise<T>,
    ttlMs?: number,
  ): Promise<T> {
    const normalizedKey = validateIdempotencyKey(key);
    validateNonEmptyString(caller, 'caller');
    validateNonEmptyString(fingerprint, 'fingerprint');
    const resolvedTtlMs = ttlMs !== undefined ? validateIdempotencyTtl(ttlMs) : this.defaultTtlMs;

    const now = Date.now();
    const existing = this.records.get(normalizedKey);

    if (existing) {
      if (existing.status === 'completed' && existing.expiresAt <= now) {
        this.records.delete(normalizedKey);
      } else {
        if (existing.caller !== caller) {
          throw new UnauthorizedError(
            `Idempotency key "${normalizedKey}" belongs to a different caller`
          );
        }
        if (existing.fingerprint !== fingerprint) {
          throw new InvalidParametersError(
            `Idempotency key "${normalizedKey}" was already used with a different payload`
          );
        }
        if (existing.status === 'in_flight' && existing.promise) {
          return existing.promise as Promise<T>;
        }
        return existing.result as T;
      }
    }

    const record: IdempotencyRecord<T> = {
      key: normalizedKey,
      caller,
      fingerprint,
      status: 'in_flight',
      createdAt: now,
      expiresAt: now + resolvedTtlMs,
    };

    const promise = (async () => {
      try {
        const result = await executor();
        record.status = 'completed';
        record.result = result;
        record.promise = undefined;
        record.expiresAt = Date.now() + resolvedTtlMs;
        return result;
      } catch (err) {
        // Ensure failed operations do not leave partial state in the guard
        if (this.records.get(normalizedKey) === record) {
          this.records.delete(normalizedKey);
        }
        throw err;
      }
    })();

    record.promise = promise;
    this.records.set(normalizedKey, record);
    return promise;
  }

  /** Return whether a non-expired record currently exists for `key`. */
  has(key: string): boolean {
    const normalizedKey = validateIdempotencyKey(key);
    const existing = this.records.get(normalizedKey);
    if (!existing) return false;
    if (existing.status === 'completed' && existing.expiresAt <= Date.now()) {
      this.records.delete(normalizedKey);
      return false;
    }
    return true;
  }

  /** Return the current non-expired record for `key`, if any. */
  get<T = unknown>(key: string): IdempotencyRecord<T> | undefined {
    const normalizedKey = validateIdempotencyKey(key);
    const existing = this.records.get(normalizedKey);
    if (!existing) return undefined;
    if (existing.status === 'completed' && existing.expiresAt <= Date.now()) {
      this.records.delete(normalizedKey);
      return undefined;
    }
    return existing as IdempotencyRecord<T>;
  }

  /** Remove a specific key (or all keys when omitted) from the guard. */
  clear(key?: string): void {
    if (key === undefined) {
      this.records.clear();
      return;
    }
    const normalizedKey = validateIdempotencyKey(key);
    this.records.delete(normalizedKey);
  }

  /** Number of records currently tracked. */
  get size(): number {
    return this.records.size;
  }
}

// ─── BatchTransactionBuilder ──────────────────────────────────────────────────

/**
 * Maximum number of operations per batch.
 * Stellar protocol allows up to 100 operations per transaction; we cap at 50
 * to leave room for fee-bump and auth operations.
 */
const BATCH_MAX_OPS = 50;

/** Default per-operation fee contribution in stroops when none is specified. */
const BATCH_BASE_OP_FEE = 100;

/** Fixed overhead added on top of summed per-operation fees to cover envelope costs. */
const BATCH_OVERHEAD_FEE = 1000;

/**
 * Normalize a raw Soroban RPC simulation response into the public
 * {@link SimulationResult} shape.
 */
function normalizeSimulationResult(simulation: any): SimulationResult {
  if (!simulation || typeof simulation !== 'object') {
    return {
      success: false,
      events: [],
      returnValue: null,
      gasUsed: '0',
      storageChanges: [],
      errorMessage: 'Simulation returned no result',
    };
  }

  const events: SimulationEvent[] = (simulation.events || []).map((evt: any) => ({
    contractId: evt.contractId || '',
    topics: evt.topic || evt.topics || [],
    data: evt.data ?? null,
  }));

  const storageChanges: StorageChange[] = (simulation.stateChanges || [])
    .filter((change: any) => change.type === 'contract_data')
    .map((change: any) => ({
      contractId: change.contractId || '',
      key: change.key || '',
      oldValue: change.oldValue,
      newValue: change.newValue,
    }));

  const isSuccess = simulation.result !== undefined && !simulation.error;
  const errorMessage = simulation.error || (isSuccess ? undefined : 'Simulation returned no result');

  return {
    success: isSuccess,
    events,
    returnValue: simulation.result ?? null,
    gasUsed: String(simulation.cost?.cpuInsns || 0),
    storageChanges,
    errorMessage,
  };
}

/**
 * Builder for creating and submitting multi-operation Stellar transactions.
 *
 * All operations added via {@link add} are collected and then submitted as a
 * single **atomic** Stellar transaction when {@link submit} is called.
 * Stellar's atomicity guarantee means any failure causes the entire batch to
 * revert — no partial state changes are ever committed on-chain.
 *
 * Cross-contract batches are fully supported: each
 * {@link BatchTransactionOperation} may target a different contract.
 *
 * @example
 * ```ts
 * const batch = sdk.createBatch();
 *
 * batch
 *   .add({ label: 'mint',       contractId: tokenAddr,    functionName: 'mint',                args: [toScVal(to), toScVal(amount)] })
 *   .add({ label: 'distribute', contractId: dividendAddr, functionName: 'create_distribution', args: [toScVal(opts)] });
 *
 * console.log('estimated gas:', batch.estimateGas());
 * const result = await batch.submit(sourceAddress);
 * console.log('tx hash:', result.transactionHash);
 * ```
 */
export class BatchTransactionBuilder {
  private readonly operations: BatchTransactionOperation[] = [];
  private readonly serverUrl: string;
  private readonly networkPassphrase: string;
  private readonly logger: Logger;
  private readonly idempotencyGuard: IdempotencyGuard;

  constructor(
    serverUrl: string,
    networkPassphrase: string,
    idempotencyGuard: IdempotencyGuard = new IdempotencyGuard(),
  ) {
    validateServerUrl(serverUrl, 'serverUrl');
    validateNonEmptyString(networkPassphrase, 'networkPassphrase');
    this.serverUrl = serverUrl;
    this.networkPassphrase = networkPassphrase;
    this.idempotencyGuard = idempotencyGuard;
    this.logger = createLogger('BatchTransactionBuilder');
  }

  // ─── add ───────────────────────────────────────────────────────────────────

  /**
   * Append a contract-call operation to the batch.
   *
   * @param operation - Descriptor with `label`, `contractId`, `functionName`,
   *   `args`, and an optional per-operation `fee`.
   * @returns `this` — supports method chaining.
   * @throws {InvalidParametersError} if the batch is already full (≥ {@link BATCH_MAX_OPS})
   *   or if required fields are missing/invalid.
   */
  add(operation: BatchTransactionOperation): this {
    if (this.operations.length >= BATCH_MAX_OPS) {
      throw new InvalidParametersError(
        `Batch cannot exceed ${BATCH_MAX_OPS} operations (currently ${this.operations.length}). ` +
        `Split into multiple batches.`
      );
    }
    validateNonEmptyString(operation.label,        'operation.label');
    validateNonEmptyString(operation.contractId,   'operation.contractId');
    validateNonEmptyString(operation.functionName, 'operation.functionName');
    if (!Array.isArray(operation.args)) {
      throw new InvalidParametersError('operation.args must be an array');
    }
    if (operation.fee != null && (typeof operation.fee !== 'number' || operation.fee <= 0)) {
      throw new InvalidParametersError('operation.fee must be a positive number when provided');
    }

    this.operations.push({ ...operation });
    this.logger.info('Operation queued in batch', {
      label: operation.label,
      contractId: operation.contractId,
      functionName: operation.functionName,
      totalOps: this.operations.length,
    });
    return this;
  }

  // ─── build ─────────────────────────────────────────────────────────────────

  /**
   * Return a snapshot of all queued operations without submitting.
   *
   * Useful for previewing or serialising the batch before calling
   * {@link submit}.
   *
   * @throws {InvalidParametersError} if the batch is empty.
   */
  build(): BatchTransactionOperation[] {
    if (this.operations.length === 0) {
      throw new InvalidParametersError(
        'Cannot build an empty batch — add at least one operation first'
      );
    }
    return [...this.operations];
  }

  // ─── estimateGas ───────────────────────────────────────────────────────────

  /**
   * Estimate the total fee for this batch in stroops.
   *
   * Formula: `sum(op.fee ?? BATCH_BASE_OP_FEE) + BATCH_OVERHEAD_FEE`
   *
   * @returns Estimated total fee as a decimal string.
   */
  estimateGas(): string {
    const opsTotal = this.operations.reduce(
      (sum, op) => sum + (op.fee ?? BATCH_BASE_OP_FEE),
      0,
    );
    return String(opsTotal + BATCH_OVERHEAD_FEE);
  }

  // ─── submit ────────────────────────────────────────────────────────────────

  /**
   * Build and submit all queued operations as a single atomic Stellar transaction.
   *
   * **Atomicity**: if any operation is rejected on-chain, Stellar reverts the
   * entire transaction. `operationResults` in the thrown error will mark every
   * operation as failed.
   *
   * @param source    - The Stellar account that signs the transaction.
   * @param txOptions - Optional fee and timeout overrides.
   * @returns {@link BatchTransactionResult} with the hash and per-operation outcomes.
   * @throws {InvalidParametersError} if the batch is empty or `source` is invalid.
   * @throws {TransactionError} wrapping the network failure with full
   *   `operationResults` so callers can diagnose which entry caused the revert.
   */
  async submit(
    source: Address,
    txOptions: IdempotentTransactionOptions & SimulationOptions = {},
  ): Promise<BatchTransactionResult> {
    validateAddress(source, 'source');
    if (this.operations.length === 0) {
      throw new InvalidParametersError(
        'Cannot submit an empty batch — call add() with at least one operation first'
      );
    }
    if (txOptions.fee != null && (typeof txOptions.fee !== 'number' || txOptions.fee <= 0)) {
      throw new InvalidParametersError('txOptions.fee must be a positive number');
    }
    if (txOptions.timeout != null && (typeof txOptions.timeout !== 'number' || txOptions.timeout <= 0)) {
      throw new InvalidParametersError('txOptions.timeout must be a positive number');
    }
    if (txOptions.skipSimulation != null && typeof txOptions.skipSimulation !== 'boolean') {
      throw new InvalidParametersError('txOptions.skipSimulation must be a boolean');
    }

    const estimatedFee = parseInt(this.estimateGas(), 10);
    const fee = txOptions.fee ?? estimatedFee;

    const executeSubmit = async (): Promise<BatchTransactionResult> => {
      this.logger.info('Submitting batch transaction', {
        source: source.toString(),
        operationCount: this.operations.length,
        estimatedFee,
      });

      try {
        const { SorobanRpc, TransactionBuilder, Operation } = await import('stellar-sdk');
        const server = new SorobanRpc.Server(this.serverUrl);
        const account = await server.getAccount(source.toString());

        const builder = new TransactionBuilder(account, {
          fee: fee.toString(),
          networkPassphrase: this.networkPassphrase,
        });

        for (const op of this.operations) {
          builder.addOperation(
            Operation.invokeContractFunction({
              contract: op.contractId,
              function: op.functionName,
              args: op.args as any[],
            }),
          );
        }

        const tx = builder
          .setTimeout(txOptions.timeout ?? DEFAULT_TIMEOUT_SECONDS)
          .build();

        let simulation: SimulationResult | undefined;
        if (txOptions.skipSimulation) {
          simulation = {
            success: true,
            events: [],
            gasUsed: '0',
            storageChanges: [],
          };
        } else if (typeof (server as any).simulateTransaction === 'function') {
          const rawSimulation = await (server as any).simulateTransaction(tx);
          simulation = normalizeSimulationResult(rawSimulation);
          if (!simulation.success) {
            const simMsg = simulation.errorMessage || 'Transaction simulation failed';
            throw new TransactionError(
              `Batch simulation failed: ${simMsg}`,
              { simulation },
            );
          }
        }

        const response = await server.sendTransaction(tx);
        if ((response as any).status === 'ERROR') {
          throw new TransactionError(
            `Batch rejected by network: ${JSON.stringify((response as any).errorResult ?? '')}`,
            simulation ? { simulation } : undefined,
          );
        }

        const hash: string = (response as any).hash;
        const operationResults: BatchTransactionResult['operationResults'] =
          this.operations.map(op => ({ label: op.label, success: true }));

        this.logger.info('Batch transaction submitted successfully', {
          hash,
          operationCount: this.operations.length,
        });

        return {
          transactionHash: hash,
          success: true,
          operationResults,
          totalFee: fee.toString(),
          estimatedGas: estimatedFee.toString(),
          ...(simulation ? { simulation } : {}),
        };
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        const simulation: SimulationResult | undefined = (err as any)?.details?.simulation;
        this.logger.error('Batch transaction failed — all operations reverted', {
          error: msg,
          operationCount: this.operations.length,
        });

        const operationResults: BatchTransactionResult['operationResults'] =
          this.operations.map(op => ({ label: op.label, success: false, errorMessage: msg }));

        throw new TransactionError(
          `Batch failed — all ${this.operations.length} operations reverted: ${msg}`,
          simulation ? { operationResults, simulation } : { operationResults },
        );
      }
    };

    if (txOptions.idempotencyKey !== undefined) {
      const fingerprint = JSON.stringify({
        type: 'batch_submit',
        fee,
        timeout: txOptions.timeout ?? DEFAULT_TIMEOUT_SECONDS,
        operations: this.operations.map(op => ({
          label: op.label,
          contractId: op.contractId,
          functionName: op.functionName,
          args: op.args,
          fee: op.fee ?? null,
        })),
      });
      return this.idempotencyGuard.execute(
        txOptions.idempotencyKey,
        source.toString(),
        fingerprint,
        executeSubmit,
        txOptions.idempotencyTtlMs,
      );
    }

    return executeSubmit();
  }

  // ─── Utility ───────────────────────────────────────────────────────────────

  /** Number of operations currently queued. */
  get size(): number {
    return this.operations.length;
  }

  /** Remove all queued operations and reset to an empty state. */
  clear(): void {
    this.operations.length = 0;
    this.logger.info('Batch cleared');
  }
}

// Configuration utilities
export class StellarRWASDK {
  private config: RWASDKConfig;
  private logger: Logger;
  
  // Client instances
  public assetFactory: AssetFactory;
  public complianceClient: ComplianceClient;
  public dividendClient: DividendClient;
  public marketClient: MarketClient;
  public custodyClient: CustodyClient;

  private _portfolioCache: Map<string, { data: Portfolio; expiry: number }> = new Map();
  private readonly _idempotencyGuard: IdempotencyGuard = new IdempotencyGuard();

  /** Active retry policy for transient network failures (Issue #191). */
  public retryConfig: RetryConfig;
  private _retryListener?: RetryEventListener;

  constructor(config: RWASDKConfig & { retry?: Partial<RetryConfig> }) {
    validateServerUrl(config.stellar.serverUrl, 'config.stellar.serverUrl');
    validateNonEmptyString(config.stellar.passphrase, 'config.stellar.passphrase');
    this.config = config;
    this.retryConfig = { ...defaultRetryConfig, ...(config.retry ?? {}) };
    this.logger = createLogger('StellarRWASDK');
    this.logger.info('Initializing SDK', { network: config.stellar.network, serverUrl: config.stellar.serverUrl });
    
    // Initialize all clients
    this.assetFactory = new AssetFactory(
      config.stellar.serverUrl,
      config.contracts.assetFactory,
      config.stellar.passphrase
    );
    this.complianceClient = new ComplianceClient(config);
    this.dividendClient = new DividendClient(config);
    this.marketClient = new MarketClient(config);
    this.custodyClient = new CustodyClient(
      config.contracts.custodyValidator,
      config.stellar.serverUrl,
      config.stellar.passphrase
    );
    this.logger.info('SDK initialized successfully');
  }

  /**
   * Serialize any value (SDK result, portfolio, order book, …) to a
   * JSON-safe structure with every BigInt rendered as a decimal string.
   * Use this when returning SDK data from a JSON HTTP API. (Issue #193)
   */
  toJSONSafe<T = any>(value: T): any {
    return serializeBigInts(value);
  }

  /**
   * `JSON.stringify` with lossless BigInt support (tagged `{"$bigint":"n"}`
   * format restored by {@link StellarRWASDK.parseJSON}). (Issue #193)
   */
  stringifyJSON(value: any, space?: string | number): string {
    return stringifyJSON(value, space);
  }

  /**
   * `JSON.parse` that restores BigInt values produced by
   * {@link StellarRWASDK.stringifyJSON}. (Issue #193)
   */
  parseJSON<T = any>(text: string): T {
    return parseJSON<T>(text);
  }

  /**
   * Create a token client for a specific RWA token
   */
  createTokenClient(tokenAddress: Address): TokenClient {
    if (tokenAddress == null) {
      throw new InvalidParametersError('tokenAddress is required');
    }
    return new TokenClient(this.config, tokenAddress);
  }

  /**
   * Create a new {@link BatchTransactionBuilder} pre-configured with this
   * SDK's network settings.
   *
   * Use the returned builder to queue multiple contract-call operations and
   * then submit them as a single atomic Stellar transaction.
   *
   * @example
   * ```ts
   * const batch = sdk.createBatch();
   * batch.add({ label: 'mint', contractId: token, functionName: 'mint', args });
   * batch.add({ label: 'lock', contractId: token, functionName: 'lock_tokens', args });
   * const result = await batch.submit(signerAddress);
   * ```
   */
  createBatch(): BatchTransactionBuilder {
    return new BatchTransactionBuilder(
      this.config.stellar.serverUrl,
      this.config.stellar.passphrase,
      this._idempotencyGuard,
    );
  }

  /**
   * Execute an arbitrary transaction submission with duplicate-submission
   * protection keyed by a caller-supplied idempotency key.
   *
   * @param caller               - The Stellar address authorizing the submission.
   * @param idempotencyKey       - Caller-supplied idempotency key (1–128 chars).
   * @param operationFingerprint - Deterministic string identifying the operation payload.
   * @param executor             - Async function performing the underlying submission.
   * @param options              - Optional `{ ttlMs }` override for record retention.
   * @throws {InvalidParametersError} if inputs are invalid or the key is reused with a different payload.
   * @throws {UnauthorizedError} if the key is already owned by a different caller.
   */
  async executeIdempotent<T>(
    caller: Address,
    idempotencyKey: string,
    operationFingerprint: string,
    executor: () => Promise<T>,
    options?: { ttlMs?: number },
  ): Promise<T> {
    validateAddress(caller, 'caller');
    return this._idempotencyGuard.execute(
      idempotencyKey,
      caller.toString(),
      operationFingerprint,
      executor,
      options?.ttlMs,
    );
  }

  /**
   * Clear a specific idempotency key (or all keys when omitted) from this SDK instance.
   */
  clearIdempotencyKey(idempotencyKey?: string): void {
    this._idempotencyGuard.clear(idempotencyKey);
  }

  /**
   * Get current configuration
   */
  getConfig(): RWASDKConfig {
    return this.config;
  }

  /**
   * Update configuration
   */
  updateConfig(newConfig: Partial<RWASDKConfig>): void {
    if (newConfig.stellar?.serverUrl) {
      validateServerUrl(newConfig.stellar.serverUrl, 'config.stellar.serverUrl');
    }
    if (newConfig.stellar?.passphrase) {
      validateNonEmptyString(newConfig.stellar.passphrase, 'config.stellar.passphrase');
    }
    if (newConfig.contracts?.assetFactory) {
      validateAddress(newConfig.contracts.assetFactory, 'config.contracts.assetFactory');
    }
    if (newConfig.contracts?.complianceRegistry) {
      validateAddress(newConfig.contracts.complianceRegistry, 'config.contracts.complianceRegistry');
    }
    if (newConfig.contracts?.dividendDistributor) {
      validateAddress(newConfig.contracts.dividendDistributor, 'config.contracts.dividendDistributor');
    }
    if (newConfig.contracts?.secondaryMarket) {
      validateAddress(newConfig.contracts.secondaryMarket, 'config.contracts.secondaryMarket');
    }
    if (newConfig.contracts?.custodyValidator) {
      validateAddress(newConfig.contracts.custodyValidator, 'config.contracts.custodyValidator');
    }
    this.logger.info('Updating SDK configuration', { newConfig: Object.keys(newConfig) });
    this.config = { ...this.config, ...newConfig };
    
    // Reinitialize clients with new config
    this.assetFactory = new AssetFactory(
      this.config.stellar.serverUrl,
      this.config.contracts.assetFactory,
      this.config.stellar.passphrase
    );
    this.complianceClient = new ComplianceClient(this.config);
    this.dividendClient = new DividendClient(this.config);
    this.marketClient = new MarketClient(this.config);
    this.custodyClient = new CustodyClient(
      this.config.contracts.custodyValidator,
      this.config.stellar.serverUrl,
      this.config.stellar.passphrase
    );
    this.logger.info('SDK configuration updated');
  }

  /**
   * Get network information
   */
  async getNetworkInfo(): Promise<{
    network: string;
    serverUrl: string;
    horizonUrl?: string;
    latestLedger: number;
    protocolVersion: number;
  }> {
    try {
      const server = new (await import('stellar-sdk')).Server(this.config.stellar.serverUrl);
      const network = await server.network();
      
      return {
        network: this.config.stellar.network,
        serverUrl: this.config.stellar.serverUrl,
        horizonUrl: this.config.stellar.horizonUrl,
        latestLedger: network.latestLedger,
        protocolVersion: network.protocolVersion
      };
    } catch (error) {
      throw new NetworkError(`Failed to get network info: ${error.message}`);
    }
  }

  /**
   * Validate configuration
   */
  validateConfig(): void {
    if (!this.config.stellar) {
      throw new InvalidParametersError('Stellar configuration is required');
    }

    if (!this.config.stellar.network) {
      throw new InvalidParametersError('Stellar network is required');
    }

    if (!this.config.stellar.serverUrl) {
      throw new InvalidParametersError('Stellar server URL is required');
    }

    if (!this.config.stellar.passphrase) {
      throw new InvalidParametersError('Stellar passphrase is required');
    }

    if (!this.config.contracts) {
      throw new InvalidParametersError('Contracts configuration is required');
    }

    const requiredContracts = [
      'assetFactory',
      'complianceRegistry',
      'dividendDistributor',
      'secondaryMarket',
      'custodyValidator'
    ];

    for (const contract of requiredContracts) {
      if (!this.config.contracts[contract]) {
        throw new InvalidParametersError(`${contract} contract address is required`);
      }
    }
  }

  /**
   * Create a complete RWA token deployment workflow
   */
  async deployCompleteRWAToken(
    deployer: Address,
    options: DeploymentOptions,
    txOptions: IdempotentTransactionOptions = {}
  ): Promise<{
    tokenAddress: Address;
    assetFactoryHash: string;
    complianceHash: string;
    dividendHash: string;
    marketHash: string;
  }> {
    validateAddress(deployer, 'deployer');
    if (txOptions.fee != null) {
      if (typeof txOptions.fee !== 'number' || txOptions.fee <= 0) {
        throw new InvalidParametersError('txOptions.fee must be a positive number');
      }
    }
    if (txOptions.timeout != null) {
      if (typeof txOptions.timeout !== 'number' || txOptions.timeout <= 0) {
        throw new InvalidParametersError('txOptions.timeout must be a positive number');
      }
    }

    const executeDeploy = async () => {
      try {
        // Step 1: Deploy the RWA token
        const tokenResult = await this.assetFactory.deployRWAToken(
          deployer,
          options,
          txOptions
        );

        // Step 2: Initialize compliance for the token (if needed)
        let complianceHash = '';
        if (options.initializeCompliance) {
          complianceHash = await this.complianceClient.initialize(
            deployer,
            deployer, // Use deployer as admin
            options.kycRequired || true,
            options.transferRestrictions || true,
            txOptions
          );
        }

        // Step 3: Add token to secondary market
        const marketHash = await this.marketClient.addSupportedToken(
          deployer,
          tokenResult.tokenAddress,
          txOptions
        );

        // Step 4: Initialize dividend distributor (if needed)
        let dividendHash = '';
        if (options.initializeDividends) {
          // This would be handled by the asset factory during token deployment
          dividendHash = tokenResult.assetFactoryHash;
        }

        return {
          tokenAddress: tokenResult.tokenAddress,
          assetFactoryHash: tokenResult.transactionHash,
          complianceHash,
          dividendHash,
          marketHash
        };
      } catch (error) {
        throw new ContractError(`Complete deployment failed: ${error.message}`);
      }
    };

    if (txOptions.idempotencyKey !== undefined) {
      const fingerprint = JSON.stringify({
        type: 'deploy_complete_rwa_token',
        tokenContract: options.tokenContract?.toString?.() ?? String(options.tokenContract),
        name: options.name,
        symbol: options.symbol,
        totalSupply: options.totalSupply,
        decimals: options.decimals,
        assetType: options.assetType,
      });
      return this._idempotencyGuard.execute(
        txOptions.idempotencyKey,
        deployer.toString(),
        fingerprint,
        executeDeploy,
        txOptions.idempotencyTtlMs,
      );
    }

    return executeDeploy();
  }

  /**
   * Get comprehensive portfolio overview for a user
   */
  async getUserPortfolio(user: Address): Promise<Portfolio> {
    validateAddress(user, 'user');

    const cacheKey = user.toString();
    const cached = this._portfolioCache.get(cacheKey);
    if (cached && cached.expiry > Date.now()) {
      return cached.data;
    }

    try {
      const assets = await this.assetFactory.getAllAssets();
      if (!assets || assets.length === 0) {
        return { assets: [], totalValue: '0', totalDividends: '0', votingPower: '0' };
      }

      const tokenClients = assets.map((asset: any) => {
        const addr = asset.token_address || asset.address;
        return addr ? this.createTokenClient(new Address(addr)) : null;
      }).filter(Boolean) as TokenClient[];

      const balances = await Promise.allSettled(
        tokenClients.map((tc) => tc.getBalance(user))
      );

      const holdings: Portfolio['assets'] = [];
      let totalValue = 0n;
      let totalDividends = 0n;
      let totalVotingPower = 0n;

      for (let i = 0; i < balances.length; i++) {
        const result = balances[i];
        if (result.status !== 'fulfilled') continue;
        const bal = result.value;
        const assetVal = BigInt(bal.amount || '0');
        const locked = BigInt(bal.lockedAmount || '0');
        const value = assetVal + locked;
        totalValue += value;
        totalDividends += BigInt(bal.votingPower || '0');
        totalVotingPower += BigInt(bal.votingPower || '0');

        const info = await tokenClients[i].getTokenInfo().catch(() => null);
        holdings.push({
          asset: info as any,
          balance: bal,
          value: value.toString(),
          percentage: 0,
          dividends: bal.votingPower || '0',
        });
      }

      const totalValueBN = totalValue;
      for (const h of holdings) {
        h.percentage = totalValueBN > 0n
          ? Number((BigInt(h.value) * 10000n) / totalValueBN) / 100
          : 0;
      }

      const portfolio: Portfolio = {
        assets: holdings,
        totalValue: totalValue.toString(),
        totalDividends: totalDividends.toString(),
        votingPower: totalVotingPower.toString(),
      };

      this._portfolioCache.set(cacheKey, { data: portfolio, expiry: Date.now() + 60_000 });
      return portfolio;
    } catch (error) {
      throw new ContractError(`Failed to get user portfolio: ${error.message}`);
    }
  }

  /**
   * Alias for getUserPortfolio
   */
  async getPortfolio(user: Address): Promise<Portfolio> {
    return this.getUserPortfolio(user);
  }

  /**
   * Get platform-wide statistics
   */
  async getPlatformStats(): Promise<{
    totalAssets: number;
    totalVolume24h: string;
    totalMarketCap: string;
    activeOrders: number;
    activeDistributions: number;
    verifiedAssets: number;
    totalUsers: number;
    complianceRate: number;
  }> {
    try {
      // This would aggregate data from all contracts
      // For now, return a placeholder implementation
      throw new ContractError('getPlatformStats not implemented');
    } catch (error) {
      throw new ContractError(`Failed to get platform stats: ${error.message}`);
    }
  }

  /**
   * Simulate a transaction before submission to catch errors without spending gas.
   * (Issue #208)
   *
   * @param tx - The Stellar transaction to simulate
   * @param options - Optional simulation settings (skipSimulation, feeEstimation)
   * @returns SimulationResult with success status, events, gasUsed, and storageChanges
   */
  async simulateTransaction(
    tx: any,
    options: SimulationOptions = {}
  ): Promise<SimulationResult> {
    if (options.skipSimulation) {
      return {
        success: true,
        events: [],
        gasUsed: '0',
        storageChanges: [],
      };
    }

    if (tx == null) {
      throw new InvalidParametersError('tx is required for transaction simulation');
    }

    try {
      const sdkModule = await import('stellar-sdk');
      const ServerCtor = (sdkModule as any).SorobanRpc?.Server ?? (sdkModule as any).Server;
      const server = new ServerCtor(this.config.stellar.serverUrl);
      const simulation = await server.simulateTransaction(tx);
      const result = normalizeSimulationResult(simulation);

      if (!result.success) {
        this.logger.warn('Transaction simulation failed', {
          errorMessage: result.errorMessage,
          gasUsed: result.gasUsed,
        });
      } else {
        this.logger.info('Transaction simulation succeeded', { gasUsed: result.gasUsed });
      }

      return result;
    } catch (error: any) {
      this.logger.error('Transaction simulation error', { error: error.message });
      throw new TransactionError(`Transaction simulation failed: ${error.message}`, error);
    }
  }

  /**
   * Validate a transaction via pre-flight simulation before submission.
   * (Issue #208)
   *
   * This provides a pre-submission validation layer. The actual transaction
   * submission is handled by individual client methods (assetFactory, marketClient,
   * etc.), which should call simulateTransaction internally before submitting.
   *
   * Use skipSimulation: true for trusted/recurring transactions.
   *
   * @param tx - The Stellar transaction to validate
   * @param txOptions - Options including skipSimulation
   * @returns Simulation result if validation passed
   * @throws TransactionError if simulation fails
   */
  async validateAndSimulate(
    tx: any,
    txOptions: TransactionOptions & SimulationOptions = {}
  ): Promise<SimulationResult> {
    const simulation = await this.simulateTransaction(tx, { feeEstimation: true, ...txOptions });
    if (!simulation.success) {
      throw new TransactionError(
        `Transaction validation failed: ${simulation.errorMessage}`,
        { simulation }
      );
    }
    return simulation;
  }

  // ─── signAndSubmit ──────────────────────────────────────────────────────────

  /**
   * Sign and submit a pre-built Stellar transaction through the full safe
   * lifecycle: **validate inputs → simulate → sign → submit → confirm**.
   *
   * ## Lifecycle
   *
   * 1. **Input validation** — `tx` and `signerSecret` are validated before any
   *    network call. An {@link InvalidParametersError} is thrown immediately
   *    when either value is missing or malformed, leaving no partial state.
   *
   * 2. **Pre-flight simulation** (skippable via `options.skipSimulation`) —
   *    the transaction is simulated against the Soroban RPC node. If simulation
   *    reports a failure the method throws a {@link TransactionError} and the
   *    transaction is **never submitted**. This prevents fee loss on
   *    transactions that would be rejected on-chain.
   *
   * 3. **Signing** — the transaction envelope is signed with the provided
   *    Stellar secret key. The key must belong to the account named as the
   *    transaction source, or be a valid co-signer for multi-sig setups.
   *    Passing an incorrect key does not throw here; the network rejects the
   *    transaction at submission with {@link ErrorCode.TX_BAD_AUTH}.
   *
   * 4. **Submission** — the signed envelope is forwarded to the configured
   *    Soroban RPC `sendTransaction` endpoint. Network-level rejections
   *    (malformed XDR, sequence mismatch, insufficient fee, etc.) surface as a
   *    {@link TransactionError} whose `details` carry the raw Horizon error
   *    body. **No partial state is committed** because Stellar transactions are
   *    atomic — either all operations succeed or none do.
   *
   * 5. **Confirmation polling** (skippable via `options.skipConfirmation`) —
   *    the method polls `getTransaction` until the status transitions to
   *    `SUCCESS` or `FAILED`, or until `confirmationPolls` attempts are
   *    exhausted. A `FAILED` on-chain status throws a {@link TransactionError}.
   *    When polling is skipped, `result.confirmed` is `false`.
   *
   * ## Authorization
   *
   * The caller is solely responsible for supplying the correct signing key.
   * The SDK never stores secret keys; `signerSecret` is used once to call
   * `Keypair.fromSecret(signerSecret).sign(tx)` and is not retained after
   * the call returns.
   *
   * For multi-signature accounts, sign the transaction externally and submit
   * the already-signed envelope via {@link BatchTransactionBuilder.submit} or
   * the lower-level Soroban RPC directly.
   *
   * ## Error semantics
   *
   * | Condition | Error thrown | Side effects |
   * |---|---|---|
   * | `tx` is null/undefined | `InvalidParametersError` | none |
   * | `signerSecret` is missing or not a valid Stellar secret | `InvalidParametersError` | none |
   * | Simulation fails | `TransactionError` | none — tx not submitted |
   * | Network rejects submission | `TransactionError` | none — tx not on-chain |
   * | On-chain status is `FAILED` | `TransactionError` | none — Stellar atomically reverts |
   *
   * @param tx           - A pre-built, **unsigned** Stellar transaction object
   *                       (returned by `TransactionBuilder.build()`). The
   *                       object must expose `.sign(keypair)` and be acceptable
   *                       to `SorobanRpc.Server.sendTransaction`.
   * @param signerSecret - Stellar secret key (starts with `S`, 56 characters)
   *                       for the account that authorises this transaction.
   * @param options      - Optional signing and submission settings.
   *
   * @returns {@link SignAndSubmitResult} with the hash, fee, confirmation
   *          status, and simulation result.
   *
   * @throws {InvalidParametersError} when `tx` is null/undefined or
   *         `signerSecret` fails Stellar key validation.
   * @throws {TransactionError} when simulation reports a failure, the network
   *         rejects the submission, or the on-chain status is `FAILED`.
   *
   * @example
   * ```ts
   * // Build the transaction with TransactionBuilder, then sign and submit:
   * const result = await sdk.signAndSubmit(tx, process.env.SIGNER_SECRET!, {
   *   skipSimulation: false,
   *   confirmationPolls: 10,
   * });
   * console.log('confirmed tx:', result.transactionHash, result.status);
   * ```
   */
  async signAndSubmit(
    tx: any,
    signerSecret: string,
    options: SigningOptions = {},
  ): Promise<SignAndSubmitResult> {
    // ── 1. Input validation ──────────────────────────────────────────────────
    if (tx == null) {
      throw new InvalidParametersError('tx is required and must be a pre-built transaction object');
    }
    if (typeof tx.sign !== 'function') {
      throw new InvalidParametersError(
        'tx must be a Stellar transaction with a .sign(keypair) method',
      );
    }
    if (!signerSecret || typeof signerSecret !== 'string') {
      throw new InvalidParametersError('signerSecret is required');
    }

    // Validate and derive keypair early so a bad key fails before any network IO.
    let keypair: any;
    try {
      const { Keypair } = await import('stellar-sdk');
      keypair = Keypair.fromSecret(signerSecret);
    } catch {
      throw new InvalidParametersError(
        'signerSecret is not a valid Stellar secret key (must start with S, 56 characters)',
      );
    }

    if (options.fee != null && (typeof options.fee !== 'number' || options.fee <= 0)) {
      throw new InvalidParametersError('options.fee must be a positive number');
    }
    if (options.timeout != null && (typeof options.timeout !== 'number' || options.timeout <= 0)) {
      throw new InvalidParametersError('options.timeout must be a positive number');
    }
    const confirmationPolls =
      options.confirmationPolls != null ? options.confirmationPolls : 10;
    if (typeof confirmationPolls !== 'number' || confirmationPolls < 0) {
      throw new InvalidParametersError('options.confirmationPolls must be a non-negative integer');
    }

    this.logger.info('signAndSubmit: starting lifecycle', {
      skipSimulation: options.skipSimulation ?? false,
      skipConfirmation: options.skipConfirmation ?? false,
      confirmationPolls,
    });

    // ── 2. Pre-flight simulation ─────────────────────────────────────────────
    let simulation: SimulationResult | null = null;
    if (!options.skipSimulation) {
      simulation = await this.simulateTransaction(tx, { feeEstimation: true });
      if (!simulation.success) {
        throw new TransactionError(
          `signAndSubmit: simulation failed — transaction not submitted. ` +
            `Reason: ${simulation.errorMessage ?? 'unknown'}`,
          { simulation },
        );
      }
      this.logger.info('signAndSubmit: simulation passed', { gasUsed: simulation.gasUsed });
    }

    // ── 3. Sign ──────────────────────────────────────────────────────────────
    try {
      tx.sign(keypair);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new TransactionError(`signAndSubmit: signing failed — ${msg}`, err);
    }

    this.logger.info('signAndSubmit: transaction signed', { publicKey: keypair.publicKey() });

    // ── 4. Submit ────────────────────────────────────────────────────────────
    const { SorobanRpc } = await import('stellar-sdk');
    const server = new SorobanRpc.Server(this.config.stellar.serverUrl);

    let sendResponse: any;
    try {
      sendResponse = await server.sendTransaction(tx);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.logger.error('signAndSubmit: submission network error', { error: msg });
      throw new TransactionError(`signAndSubmit: network error during submission — ${msg}`, err);
    }

    if (sendResponse.status === 'ERROR') {
      const errBody = sendResponse.errorResult ?? sendResponse;
      this.logger.error('signAndSubmit: submission rejected', { errorResult: errBody });
      throw new TransactionError(
        `signAndSubmit: transaction rejected by network — ${JSON.stringify(errBody)}`,
        { errorResult: errBody },
      );
    }

    const hash: string = sendResponse.hash;
    const feePaid: string =
      options.fee != null
        ? options.fee.toString()
        : (simulation?.gasUsed ?? '0');

    this.logger.info('signAndSubmit: submitted successfully', { hash });

    // ── 5. Confirmation polling ──────────────────────────────────────────────
    if (options.skipConfirmation || confirmationPolls === 0) {
      return {
        transactionHash: hash,
        confirmed: false,
        simulation,
        fee: feePaid,
        status: sendResponse.status ?? 'PENDING',
      };
    }

    let confirmed = false;
    let finalStatus = sendResponse.status ?? 'PENDING';

    for (let poll = 0; poll < confirmationPolls; poll++) {
      // Wait one approximate ledger close (~2 s) before each poll.
      await new Promise<void>((resolve) => setTimeout(resolve, 2000));
      try {
        const txRecord = await server.getTransaction(hash);
        finalStatus = (txRecord as any).status ?? finalStatus;

        if (finalStatus === SorobanRpc.Api.GetTransactionStatus.SUCCESS) {
          confirmed = true;
          break;
        }
        if (finalStatus === SorobanRpc.Api.GetTransactionStatus.FAILED) {
          this.logger.error('signAndSubmit: on-chain status FAILED', { hash, poll });
          throw new TransactionError(
            `signAndSubmit: transaction ${hash} failed on-chain (status: FAILED) — ` +
              `all operations were atomically reverted`,
            { hash, status: finalStatus },
          );
        }
        // Status is still NOT_FOUND or PENDING — keep polling.
        this.logger.info('signAndSubmit: polling confirmation', { hash, poll, status: finalStatus });
      } catch (err: unknown) {
        // Re-throw TransactionError so the FAILED branch above propagates.
        if (err instanceof TransactionError) throw err;
        // Any other polling error is non-fatal; keep polling.
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.warn('signAndSubmit: poll error (non-fatal)', { poll, error: msg });
      }
    }

    if (!confirmed) {
      this.logger.warn('signAndSubmit: confirmation timed out', { hash, confirmationPolls });
    } else {
      this.logger.info('signAndSubmit: confirmed on-chain', { hash });
    }

    return {
      transactionHash: hash,
      confirmed,
      simulation,
      fee: feePaid,
      status: finalStatus,
    };
  }

  /**
   * Estimate the gas cost of an operation before submission (Issue #194).
   *
   * Uses today's Soroban RPC `simulateTransaction` when a `tx` is provided,
   * caching estimates for common operations within the configured TTL. Falls
   * back to a deterministic heuristic when simulation is unavailable so a
   * usable fee is always produced.
   *
   * @param operation Which category of operation is being costed.
   * @param params    Transaction + contextual params for the estimate.
   * @param options   Optional overrides (server, base fee, cache TTL, congestion
   *                  multiplier).
   */
  async estimateGas(
    operation: OperationType,
    params: EstimateParams = {},
    options: GasEstimationOptions = {},
  ): Promise<GasEstimate> {
    const { SorobanRpc } = await import('stellar-sdk');
    const server = options.server ?? new SorobanRpc.Server(this.config.stellar.serverUrl);
    return estimateGas(operation, { ...params, ...options, server });
  }

  /**
   * Opt-in fee-bump transaction submission helper.
   *
   * When `options.enabled` is `true`, wraps `innerTransaction` in a Stellar
   * fee-bump transaction paid by `options.feeSource`, validates authorization,
   * signs the outer envelope with `options.signer`, and submits it.
   *
   * When `options` is omitted or `options.enabled` is not `true`, submits
   * `innerTransaction` directly without wrapping.
   *
   * @param innerTransaction - Prepared/signed inner Stellar transaction.
   * @param options          - Optional opt-in fee-bump configuration.
   * @returns Submission result including hash and whether fee-bump was applied.
   * @throws {InvalidParametersError} if inputs or fee bounds are invalid.
   * @throws {UnauthorizedError} if the fee-bump signer or fee source is unauthorized.
   * @throws {TransactionError} if submission fails or is rejected by the network.
   */
  async submitTransactionWithFeeBump(
    innerTransaction: any,
    options?: FeeBumpSubmissionOptions,
  ): Promise<FeeBumpSubmissionResult> {
    return submitFeeBumpTransaction(innerTransaction, options, {
      serverUrl: this.config.stellar.serverUrl,
      networkPassphrase: this.config.stellar.passphrase,
    });
  }
}

// ─── Opt-In Fee-Bump Transaction Submission Helper ────────────────────────────

/**
 * Signer accepted by {@link submitFeeBumpTransaction}.
 * Either a callback invoked with the built fee-bump transaction, or a
 * Stellar Keypair-like object passed to `feeBumpTx.sign(signer)`.
 */
export type FeeBumpSigner =
  | ((feeBumpTx: any) => void | Promise<void>)
  | {
      publicKey?: () => string;
      sign?: (...args: any[]) => any;
    };

/**
 * Configuration for opt-in fee-bump transaction submission.
 */
export interface FeeBumpSubmissionOptions {
  /**
   * Explicit opt-in flag. Must be `true` to wrap and submit as a fee-bump
   * transaction. When `false` or omitted, the inner transaction is submitted
   * directly without wrapping.
   */
  enabled?: boolean;
  /** Stellar account address (`G...`) paying the bumped transaction fee. */
  feeSource?: Address | string;
  /** Maximum fee in stroops (positive integer or numeric string). */
  maxFee?: number | string;
  /** Signer authorizing the fee-bump envelope on behalf of `feeSource`. */
  signer?: FeeBumpSigner;
  /**
   * Optional allowlist of authorized fee-source addresses. When provided,
   * `feeSource` must match one of the entries or {@link UnauthorizedError} is thrown.
   */
  authorizedFeeSources?: Array<Address | string>;
  /** Optional RPC/Horizon server override. */
  server?: {
    sendTransaction?: (tx: any) => Promise<any>;
    submitTransaction?: (tx: any) => Promise<any>;
  };
  /** Optional network passphrase override. */
  networkPassphrase?: string;
}

/**
 * Result returned by {@link submitFeeBumpTransaction}.
 */
export interface FeeBumpSubmissionResult {
  transactionHash: string;
  success: boolean;
  feeBumped: boolean;
  feeSource?: string;
  maxFee?: string;
  rawResponse?: any;
}

function parsePositiveFeeStroops(value: unknown, fieldName: string): bigint {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value <= 0) {
      throw new InvalidParametersError(`${fieldName} must be a positive integer in stroops`);
    }
    return BigInt(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = BigInt(value.trim());
    if (parsed <= 0n) {
      throw new InvalidParametersError(`${fieldName} must be a positive integer in stroops`);
    }
    return parsed;
  }
  throw new InvalidParametersError(`${fieldName} must be a positive integer in stroops`);
}

/**
 * Submit a Stellar transaction with opt-in fee-bump wrapping.
 *
 * - **Opt-in by default**: unless `options?.enabled === true`, submits
 *   `innerTransaction` directly without modifying or wrapping it.
 * - **Input validation**: validates `innerTransaction`, `feeSource`, `maxFee`
 *   (including ensuring `maxFee >= innerTransaction.fee` when present), and
 *   network passphrase before any network call.
 * - **Authorization**: requires an explicit `signer` when fee-bump is enabled,
 *   enforces `authorizedFeeSources` if configured, and verifies
 *   `signer.publicKey() === feeSource` when `publicKey()` is available.
 * - **Failure semantics**: never mutates `innerTransaction` or caller state;
 *   throws {@link InvalidParametersError}, {@link UnauthorizedError}, or
 *   {@link TransactionError}.
 */
export async function submitFeeBumpTransaction(
  innerTransaction: any,
  options: FeeBumpSubmissionOptions = {},
  context: { serverUrl?: string; networkPassphrase?: string } = {},
): Promise<FeeBumpSubmissionResult> {
  if (!innerTransaction || typeof innerTransaction !== 'object') {
    throw new InvalidParametersError('innerTransaction is required and must be a transaction object');
  }

  const optIn = options?.enabled === true;

  let feeSourceStr: string | undefined;
  let maxFeeStr: string | undefined;
  let passphrase: string | undefined;

  if (optIn) {
    validateAddress(options.feeSource, 'feeBump.feeSource');
    feeSourceStr = options.feeSource!.toString();

    const maxFeeBigInt = parsePositiveFeeStroops(options.maxFee, 'feeBump.maxFee');
    if (innerTransaction.fee != null) {
      const innerFeeRaw = String(innerTransaction.fee).trim();
      if (/^\d+$/.test(innerFeeRaw) && maxFeeBigInt < BigInt(innerFeeRaw)) {
        throw new InvalidParametersError(
          `feeBump.maxFee (${maxFeeBigInt.toString()}) must be greater than or equal to inner transaction fee (${innerFeeRaw})`
        );
      }
    }
    maxFeeStr = maxFeeBigInt.toString();

    passphrase = options.networkPassphrase ?? context.networkPassphrase;
    validateNonEmptyString(passphrase, 'networkPassphrase');

    if (options.authorizedFeeSources != null) {
      const allowed = new Set(options.authorizedFeeSources.map((addr) => addr.toString()));
      if (!allowed.has(feeSourceStr)) {
        throw new UnauthorizedError(
          `Fee source ${feeSourceStr} is not in the authorizedFeeSources allowlist`
        );
      }
    }

    const signer = options.signer;
    const isFnSigner = typeof signer === 'function';
    const isObjSigner =
      signer != null && typeof signer === 'object' && typeof signer.sign === 'function';
    if (!isFnSigner && !isObjSigner) {
      throw new UnauthorizedError('Fee-bump submission requires an explicit signer for feeSource');
    }

    if (isObjSigner && typeof signer.publicKey === 'function') {
      const signerPubKey = signer.publicKey();
      if (signerPubKey !== feeSourceStr) {
        throw new UnauthorizedError(
          `Fee-bump signer public key (${signerPubKey}) does not match feeSource (${feeSourceStr})`
        );
      }
    }
  }

  if (!options.server && !context.serverUrl) {
    throw new InvalidParametersError('Either options.server or serverUrl is required');
  }

  try {
    const stellarSdk = await import('stellar-sdk');
    let txToSubmit = innerTransaction;

    if (optIn) {
      const buildFeeBump = (stellarSdk.TransactionBuilder as any)?.buildFeeBumpTransaction;
      if (typeof buildFeeBump !== 'function') {
        throw new TransactionError('TransactionBuilder.buildFeeBumpTransaction is unavailable');
      }

      const feeBumpTx = buildFeeBump(
        feeSourceStr!,
        maxFeeStr!,
        innerTransaction,
        passphrase!,
      );

      if (typeof options.signer === 'function') {
        await options.signer(feeBumpTx);
      } else if (typeof feeBumpTx?.sign === 'function') {
        feeBumpTx.sign(options.signer);
      } else {
        throw new TransactionError('Built fee-bump transaction does not support signing');
      }

      txToSubmit = feeBumpTx;
    }

    const server =
      options.server ?? new (stellarSdk as any).SorobanRpc.Server(context.serverUrl!);
    const submitFn =
      typeof server.sendTransaction === 'function'
        ? (tx: any) => server.sendTransaction!(tx)
        : typeof server.submitTransaction === 'function'
          ? (tx: any) => server.submitTransaction!(tx)
          : null;

    if (!submitFn) {
      throw new TransactionError('Server does not implement sendTransaction or submitTransaction');
    }

    const response = await submitFn(txToSubmit);
    if (response?.status === 'ERROR') {
      throw new TransactionError(
        `Transaction rejected by network: ${JSON.stringify(response.errorResult ?? '')}`,
        response,
      );
    }

    const hash: string = response?.hash ?? response?.transactionHash ?? '';
    return {
      transactionHash: hash,
      success: true,
      feeBumped: optIn,
      ...(optIn ? { feeSource: feeSourceStr, maxFee: maxFeeStr } : {}),
      rawResponse: response,
    };
  } catch (error: unknown) {
    if (
      error instanceof InvalidParametersError ||
      error instanceof UnauthorizedError ||
      error instanceof TransactionError
    ) {
      throw error;
    }
    const msg = error instanceof Error ? error.message : String(error);
    throw new TransactionError(
      optIn ? `Fee-bump transaction submission failed: ${msg}` : `Transaction submission failed: ${msg}`,
      error,
    );
  }
}

// ─── Factory Function ─────────────────────────────────────────────────────────

// Factory function to create SDK instance with common configurations
export function createStellarRWASDK(
  network: 'testnet' | 'mainnet' | 'futurenet' | 'standalone',
  contracts: {
    assetFactory: Address;
    complianceRegistry: Address;
    dividendDistributor: Address;
    secondaryMarket: Address;
    custodyValidator: Address;
  },
  options?: {
    serverUrl?: string;
    horizonUrl?: string;
    defaultFeeRate?: number;
    defaultTimeout?: number;
  }
): StellarRWASDK {
  const config = STELLAR_NETWORKS[network];
  
  const sdkConfig: RWASDKConfig = {
    stellar: {
      network,
      serverUrl: options?.serverUrl || config.serverUrl,
      horizonUrl: options?.horizonUrl || config.horizonUrl,
      passphrase: config.passphrase
    },
    contracts,
    defaultFeeRate: options?.defaultFeeRate || DEFAULT_FEE_RATE,
    defaultTimeout: options?.defaultTimeout || DEFAULT_TIMEOUT_SECONDS
  };

  return new StellarRWASDK(sdkConfig);
}

// Utility functions
export function isValidAddress(address: string): boolean {
  try {
    const { Address: StellarAddress } = require('stellar-sdk');
    new StellarAddress(address);
    return true;
  } catch {
    return false;
  }
}

function safeBigInt(value: string | number): bigint {
  try {
    const str = typeof value === 'number' ? Math.floor(value).toString() : value;
    return BigInt(str);
  } catch {
    return 0n;
  }
}

export function formatAmount(amount: string | number, decimals: number = DEFAULT_DECIMALS): string {
  validateAmount(amount, 'amount');
  const num = safeBigInt(amount);
  const divisor = safeBigInt(10) ** safeBigInt(decimals);
  const whole = num / divisor;
  const fractional = num % divisor;
  
  if (fractional === 0n) {
    return whole.toString();
  }
  
  const fractionalStr = fractional.toString().padStart(decimals, '0');
  const trimmedFractional = fractionalStr.replace(/0+$/, '');
  
  return `${whole}.${trimmedFractional}`;
}

export function parseAmount(amount: string, decimals: number = DEFAULT_DECIMALS): string {
  if (!/^\d+(\.\d+)?$/.test(amount)) {
    throw new InvalidParametersError('Invalid amount format');
  }
  const [whole, fractional = ''] = amount.split('.');
  const wholeBigInt = safeBigInt(whole.replace(/[^0-9-]/g, '') || '0');
  const fractionalBigInt = fractional ? safeBigInt(fractional.padEnd(decimals, '0').slice(0, decimals)) : 0n;
  const divisor = safeBigInt(10) ** safeBigInt(decimals);
  
  return (wholeBigInt * divisor + fractionalBigInt).toString();
}

// ─── Default export ───────────────────────────────────────────────────────────
export default StellarRWASDK;
export { MetricsCollector, ConsoleExporter, PrometheusExporter, NoopExporter, createMetricsCollector } from './telemetry';
