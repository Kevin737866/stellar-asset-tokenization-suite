import { Address, Asset, Operation, Transaction, Horizon } from 'stellar-sdk';

// Core Types
export interface AssetInfo {
  name: string;
  symbol: string;
  totalSupply: string;
  decimals: number;
  assetType: AssetType;
  metadata: Record<string, string>;
  complianceRegistry: Address;
  dividendDistributor: Address;
  tokenAddress: Address;
  createdAt: Date;
  isPaused: boolean;
  isFrozen: boolean;
}

export enum AssetType {
  REAL_ESTATE = 'real_estate',
  COMMODITY = 'commodity',
  INVOICE = 'invoice',
  SECURITY = 'security',
  BOND = 'bond',
  ART = 'art',
  INTELLECTUAL_PROPERTY = 'intellectual_property'
}

export interface Balance {
  amount: string;
  lockedAmount: string;
  votingPower: string;
  lastDividendClaim: Date;
}

export interface KYCStatus {
  isVerified: boolean;
  verificationLevel: VerificationLevel;
  expiryDate: Date;
  jurisdiction: string;
  isAccredited: boolean;
  riskScore: number; // 1-5, 5=lowest risk
  amlFlags: string[];
}

export enum VerificationLevel {
  BASIC = 1,
  ENHANCED = 2,
  INSTITUTIONAL = 3
}

export interface TransferLimits {
  dailyLimit: string;
  monthlyLimit: string;
  annualLimit: string;
  remainingDaily: string;
  remainingMonthly: string;
  remainingAnnual: string;
  lastResetDaily: Date;
  lastResetMonthly: Date;
  lastResetAnnual: Date;
}

export interface ComplianceRule {
  ruleId: string;
  name: string;
  description: string;
  isActive: boolean;
  jurisdictions: string[];
  minVerificationLevel: VerificationLevel;
  requiresAccreditation: boolean;
  maxAmount: string;
}

export interface DividendDistribution {
  distributionId: number;
  tokenAddress: Address;
  currency: Currency;
  totalAmount: string;
  perTokenAmount: string;
  totalSupply: string;
  claimDeadline: Date;
  createdAt: Date;
  isActive: boolean;
  metadata: Record<string, string>;
}

export enum Currency {
  XLM = 'XLM',
  USDC = 'USDC',
  EURC = 'EURC',
  BTC = 'BTC',
  ETH = 'ETH'
}

export interface ClaimInfo {
  distributionId: number;
  claimer: Address;
  amountClaimed: string;
  claimedAt: Date;
  currency: Currency;
}

export interface DividendConfig {
  supportedCurrencies: Currency[];
  autoDistribute: boolean;
  minDistributionAmount: string;
  maxDistributionFrequency: number; // in seconds
  feeRate: number; // basis points (100 = 1%)
  feeRecipient: Address;
  minClaimWindow?: number; // in seconds; minimum claim window enforced on new distributions (default 3600)
}

export interface Order {
  orderId: number;
  orderType: OrderType;
  tokenAddress: Address;
  trader: Address;
  amount: string;
  price: string; // Price in base currency (USDC)
  totalValue: string;
  filledAmount: string;
  remainingAmount: string;
  createdAt: Date;
  expiresAt: Date;
  isActive: boolean;
  metadata: Record<string, string>;
}

export enum OrderType {
  BUY = 'buy',
  SELL = 'sell'
}

export interface Trade {
  tradeId: number;
  buyOrderId: number;
  sellOrderId: number;
  tokenAddress: Address;
  buyer: Address;
  seller: Address;
  amount: string;
  price: string;
  totalValue: string;
  feeAmount: string;
  executedAt: Date;
}

export interface MarketConfig {
  feeRate: number; // basis points (100 = 1%)
  feeRecipient: Address;
  minOrderSize: string;
  maxOrderSize: string;
  maxSpreadBps: number; // Maximum spread in basis points
  isPaused: boolean;
  supportedTokens: Address[];
  baseCurrency: Address; // USDC or similar
}

export interface OrderBook {
  tokenAddress: Address;
  buyOrders: Order[]; // Sorted by price descending
  sellOrders: Order[]; // Sorted by price ascending
  lastPrice: string;
  volume24h: string;
  lastUpdated: Date;
}

export interface CustodyProof {
  proofId: number;
  assetAddress: Address;
  assetType: AssetType;
  custodyProvider: Address;
  verificationTimestamp: Date;
  expiryTimestamp: Date;
  assetValue: string;
  assetLocation: string;
  legalTitle: string;
  insuranceCoverage: string;
  auditReportHash: string;
  oracleSignatures: string[];
  metadata: Record<string, string>;
  isValid: boolean;
}

export interface OracleInfo {
  oracleAddress: Address;
  name: string;
  jurisdiction: string;
  verificationMethods: string[];
  reputationScore: number; // 0-100
  feeRate: number; // basis points
  isActive: boolean;
  lastVerification: Date;
  totalVerifications: number;
}

export interface AssetRegistration {
  assetAddress: Address;
  assetType: AssetType;
  legalIdentifier: string; // Legal title number, registration ID, etc.
  jurisdiction: string;
  custodyRequirements: string[];
  verificationFrequency: number; // in seconds
  requiredOracles: number;
  lastVerified: Date;
  isActive: boolean;
}

export interface ValidationConfig {
  minOracleReputation: number;
  maxProofAge: number; // in seconds
  requiredVerificationMethods: string[];
  insuranceRequired: boolean;
  minInsuranceCoverage: string;
  auditRequired: boolean;
  multiOracleRequired: boolean;
  oracleConsensusThreshold: number; // percentage (0-100)
}

// Configuration Types
export interface StellarConfig {
  network: 'testnet' | 'mainnet' | 'futurenet' | 'standalone';
  serverUrl: string;
  passphrase: string;
  horizonUrl?: string;
}

export interface RWASDKConfig {
  stellar: StellarConfig;
  contracts: {
    assetFactory: Address;
    complianceRegistry: Address;
    dividendDistributor: Address;
    secondaryMarket: Address;
    custodyValidator: Address;
  };
  defaultFeeRate?: number;
  defaultTimeout?: number;
  /**
   * Default timeout, in milliseconds, applied to read-only SDK requests that
   * do not pass their own `timeoutMs`. Shared by all clients (Issue #391).
   * Defaults to {@link DEFAULT_REQUEST_TIMEOUT_MS} when omitted.
   */
  requestTimeoutMs?: number;
}

// Transaction Types
export interface TransactionOptions {
  fee?: number;
  timeout?: number;
  memo?: string;
  signers?: Address[];
}

export interface DeploymentOptions {
  /** Soroban contract address of the already-deployed RWA token WASM (linked by the factory). */
  tokenContract: Address;
  name: string;
  symbol: string;
  totalSupply: string;
  decimals: number;
  assetType: AssetType;
  metadata: Record<string, string>;
  complianceRegistry: Address;
  dividendDistributor: Address;
}

// Simulation Types (Issue #208)
export interface SimulationResult {
  success: boolean;
  events: SimulationEvent[];
  returnValue?: any;
  gasUsed: string;
  storageChanges: StorageChange[];
  errorMessage?: string;
  /** Stable SDK error code when simulation fails (Issue #394). */
  errorCode?: ErrorCode;
}

export interface SimulationEvent {
  contractId: string;
  topics: string[];
  data: any;
}

export interface StorageChange {
  contractId: string;
  key: string;
  oldValue?: string;
  newValue?: string;
}

export interface SimulationOptions {
  skipSimulation?: boolean;
  feeEstimation?: boolean;
}

// ─── Batch Transaction Types ─────────────────────────────────────────────────

/**
 * A single contract-call operation to be included in a batch transaction.
 *
 * Each operation targets one Soroban contract function. Multiple operations
 * from different contracts may be mixed in the same batch (cross-contract).
 */
export interface BatchTransactionOperation {
  /** Human-readable label for this operation — appears in logs and error messages. */
  label: string;
  /** The Soroban contract ID to invoke (C…56 chars). */
  contractId: string;
  /** The contract function name to call. */
  functionName: string;
  /** XDR-encoded arguments to pass to the function. */
  args: unknown[];
  /**
   * Optional fee contribution for this operation in stroops.
   * When omitted the builder applies a conservative per-operation default.
   */
  fee?: number;
}

/**
 * Result returned after a batch transaction has been submitted.
 *
 * Because Stellar transactions are atomic, either ALL operations succeed or
 * ALL are reverted. The \`operationResults\` array reflects the outcome for
 * each operation in the same order they were added via \`add()\`.
 */
export interface BatchTransactionResult {
  /** Stellar transaction hash of the submitted envelope. */
  transactionHash: string;
  /** \`true\` when the entire batch was accepted; \`false\` on network rejection. */
  success: boolean;
  /**
   * Per-operation outcome in insertion order.
   * On failure all entries will have \`success: false\` and an \`errorMessage\`
   * because Stellar atomically reverts the whole transaction.
   */
  operationResults: Array<{
    label: string;
    success: boolean;
    errorMessage?: string;
  }>;
  /** Actual fee consumed in stroops (as a decimal string). */
  totalFee: string;
  /** Estimated gas for the batch — sum of per-operation fees plus overhead. */
  estimatedGas: string;
}

export interface TransferOptions {
  from?: Address;
  to?: Address;
  amount: string;
  timeout?: number;
  memo?: string;
}

export interface OrderOptions {
  tokenAddress: Address;
  amount: string;
  price: string;
  expiresAt?: Date;
  metadata?: Record<string, string>;
}

export interface DividendOptions {
  tokenAddress: Address;
  currency: Currency;
  amount: string;
  claimDeadline: Date;
  metadata?: Record<string, string>;
}

export interface ComplianceOptions {
  user: Address;
  kycStatus: KYCStatus;
  transferLimits?: TransferLimits;
}

// Event Types
export interface AssetEvent {
  type: 'mint' | 'burn' | 'transfer' | 'pause' | 'unpause' | 'freeze' | 'unfreeze';
  asset: Address;
  from?: Address;
  to?: Address;
  amount: string;
  timestamp: Date;
  txHash: string;
}

export interface DividendEvent {
  type: 'distribution_created' | 'dividend_claimed';
  distributionId: number;
  token: Address;
  amount: string;
  currency: Currency;
  claimer?: Address;
  timestamp: Date;
  txHash: string;
}

export interface MarketEvent {
  type: 'order_created' | 'order_cancelled' | 'trade_executed';
  orderId?: number;
  tradeId?: number;
  token: Address;
  trader?: Address;
  amount?: string;
  price?: string;
  timestamp: Date;
  txHash: string;
}

export interface ComplianceEvent {
  type: 'kyc_updated' | 'blacklisted' | 'unblacklisted' | 'whitelisted' | 'unwhitelisted'
    | 'registry_initialized' | 'registry_migrated' | 'compliance_check' | 'outbound_compliance_check'
    | 'transfer_limit_check' | 'transfer_limits_set' | 'compliance_rule_updated';
  user?: Address;
  admin?: Address;
  reason?: string;
  kycStatus?: KYCStatus;
  amount?: string;
  result?: boolean;
  timestamp: Date;
  txHash: string;
}

export interface AuditLogEntry {
  id: string;
  eventType: string;
  admin: Address;
  target?: Address;
  details: Record<string, any>;
  timestamp: Date;
  txHash: string;
}

// Compliance report generation (issue #202). Reports are built from the
// audit trail returned by ComplianceClient.getAuditTrail, so a report only
// ever contains the events the audit trail holds for the requested window.
export enum ComplianceReportType {
  KYC_VERIFICATIONS = 'KYC_VERIFICATIONS',
  TRANSFER_ACTIVITY = 'TRANSFER_ACTIVITY',
  BLACKLIST_CHANGES = 'BLACKLIST_CHANGES',
  SUSPICIOUS_ACTIVITY = 'SUSPICIOUS_ACTIVITY',
}

export interface KYCVerificationRecord {
  user: string;
  status: string;
  verifiedBy: string;
  timestamp: Date;
  txHash: string;
}

export interface TransferActivityRecord {
  from: string;
  to: string;
  amount: string;
  compliant: boolean;
  timestamp: Date;
  txHash: string;
}

export interface BlacklistChangeRecord {
  address: string;
  action: 'added' | 'removed';
  reason: string;
  changedBy: string;
  timestamp: Date;
  txHash: string;
}

export interface SuspiciousActivityRecord {
  address: string;
  reason: string;
  riskLevel: string;
  flaggedBy: string;
  timestamp: Date;
  txHash: string;
}

export type ComplianceReportRecord =
  | KYCVerificationRecord
  | TransferActivityRecord
  | BlacklistChangeRecord
  | SuspiciousActivityRecord;

export interface ComplianceReport<T = ComplianceReportRecord> {
  type: ComplianceReportType;
  startDate: Date;
  endDate: Date;
  generatedAt: Date;
  totalRecords: number;
  records: T[];
  hasMore: boolean;
  nextCursor?: string;
  limit: number;
}

export interface ComplianceReportOptions {
  limit?: number;
  cursor?: string;
  address?: string;
  jurisdiction?: string;
}

export interface CustodyEvent {
  type: 'proof_submitted' | 'oracle_registered' | 'asset_registered';
  proofId?: number;
  asset?: Address;
  oracle?: Address;
  assetValue?: string;
  timestamp: Date;
  txHash: string;
}

// Horizon Error Types (Issue #209)
export interface HorizonErrorResult {
  result_codes: {
    transaction?: string;
    operations?: string[];
  };
  operation_results?: Array<{
    code?: string;
    type?: string;
  }>;
}

export interface HorizonErrorDetails {
  title?: string;
  status?: number;
  detail?: string;
  extras?: {
    result_codes?: {
      transaction?: string;
      operations?: string[];
    };
    result_xdr?: string;
    envelope_xdr?: string;
  };
}

export interface ParsedHorizonError {
  errorCode: ErrorCode;
  message: string;
  failedOperationIndex?: number;
  rawXDR?: string;
  stellarResultCode?: string;
}

// Error Types
export interface RWASDKError extends Error {
  code: ErrorCode;
  details?: any;
}

export enum ErrorCode {
  // Network & connectivity
  NETWORK_ERROR = 'NETWORK_ERROR',
  TIMEOUT = 'TIMEOUT',
  REQUEST_ABORTED = 'REQUEST_ABORTED',

  // Transaction errors
  TRANSACTION_FAILED = 'TRANSACTION_FAILED',
  CONTRACT_ERROR = 'CONTRACT_ERROR',

  // Account/authorization errors
  INSUFFICIENT_BALANCE = 'INSUFFICIENT_BALANCE',
  UNAUTHORIZED = 'UNAUTHORIZED',

  // Parameter validation
  INVALID_PARAMETERS = 'INVALID_PARAMETERS',

  // Asset Factory errors (1-11)
  FACTORY_ALREADY_INITIALIZED = 'FACTORY_ALREADY_INITIALIZED',
  FACTORY_NOT_INITIALIZED = 'FACTORY_NOT_INITIALIZED',
  ASSET_ALREADY_EXISTS = 'ASSET_ALREADY_EXISTS',
  ASSET_NOT_FOUND = 'ASSET_NOT_FOUND',
  TEMPLATE_NOT_FOUND = 'TEMPLATE_NOT_FOUND',
  TEMPLATE_NOT_ACTIVE = 'TEMPLATE_NOT_ACTIVE',
  COMPLIANCE_CHECK_FAILED = 'COMPLIANCE_CHECK_FAILED',
  UPGRADE_NOT_APPROVED = 'UPGRADE_NOT_APPROVED',
  GOVERNANCE_THRESHOLD_NOT_MET = 'GOVERNANCE_THRESHOLD_NOT_MET',

  // RWA Token errors (1-11)
  TOKEN_ALREADY_INITIALIZED = 'TOKEN_ALREADY_INITIALIZED',
  TOKEN_NOT_INITIALIZED = 'TOKEN_NOT_INITIALIZED',
  TOKEN_INFO_NOT_FOUND = 'TOKEN_INFO_NOT_FOUND',
  TRANSFER_PAUSED = 'TRANSFER_PAUSED',
  ASSET_FROZEN = 'ASSET_FROZEN',
  KYC_REQUIRED = 'KYC_REQUIRED',
  TRANSFER_RESTRICTION = 'TRANSFER_RESTRICTION',

  // Compliance errors (1-9)
  COMPLIANCE_FAILED = 'COMPLIANCE_FAILED',
  REGISTRY_ALREADY_INITIALIZED = 'REGISTRY_ALREADY_INITIALIZED',
  REGISTRY_NOT_INITIALIZED = 'REGISTRY_NOT_INITIALIZED',
  USER_NOT_FOUND = 'USER_NOT_FOUND',
  KYC_NOT_VERIFIED = 'KYC_NOT_VERIFIED',
  BLACKLISTED = 'BLACKLISTED',
  INVALID_JURISDICTION = 'INVALID_JURISDICTION',
  ACCREDITATION_REQUIRED = 'ACCREDITATION_REQUIRED',
  TRANSFER_LIMIT_EXCEEDED = 'TRANSFER_LIMIT_EXCEEDED',

  // Dividend errors (1-16)
  DIVIDEND_ALREADY_INITIALIZED = 'DIVIDEND_ALREADY_INITIALIZED',
  DIVIDEND_NOT_INITIALIZED = 'DIVIDEND_NOT_INITIALIZED',
  CONFIG_NOT_FOUND = 'CONFIG_NOT_FOUND',
  INSUFFICIENT_FUNDS = 'INSUFFICIENT_FUNDS',
  INVALID_AMOUNT = 'INVALID_AMOUNT',
  DISTRIBUTION_NOT_FOUND = 'DISTRIBUTION_NOT_FOUND',
  ALREADY_CLAIMED = 'ALREADY_CLAIMED',
  UNSUPPORTED_CURRENCY = 'UNSUPPORTED_CURRENCY',
  DISTRIBUTION_NOT_ACTIVE = 'DISTRIBUTION_NOT_ACTIVE',
  AUTO_DISTRIBUTION_DISABLED = 'AUTO_DISTRIBUTION_DISABLED',
  YIELD_CADENCE_NOT_REACHED = 'YIELD_CADENCE_NOT_REACHED',
  ZERO_TOTAL_SUPPLY = 'ZERO_TOTAL_SUPPLY',
  NO_TOKENS_TO_CLAIM = 'NO_TOKENS_TO_CLAIM',
  NO_DIVIDEND_AVAILABLE = 'NO_DIVIDEND_AVAILABLE',

  // Market errors (1-12)
  MARKET_ALREADY_INITIALIZED = 'MARKET_ALREADY_INITIALIZED',
  INVALID_ORDER = 'INVALID_ORDER',
  ORDER_NOT_FOUND = 'ORDER_NOT_FOUND',
  ORDER_EXPIRED = 'ORDER_EXPIRED',
  INSUFFICIENT_LIQUIDITY = 'INSUFFICIENT_LIQUIDITY',
  TRADING_PAUSED = 'TRADING_PAUSED',
  CIRCUIT_BREAKER_TRIPPED = 'CIRCUIT_BREAKER_TRIPPED',
  DIVIDEND_HALT = 'DIVIDEND_HALT',
  MIN_ORDER_SIZE_NOT_MET = 'MIN_ORDER_SIZE_NOT_MET',

  // Custody errors (1-25)
  CUSTODY_ALREADY_INITIALIZED = 'CUSTODY_ALREADY_INITIALIZED',
  CUSTODY_NOT_INITIALIZED = 'CUSTODY_NOT_INITIALIZED',
  INVALID_PROOF = 'INVALID_PROOF',
  ORACLE_OFFLINE = 'ORACLE_OFFLINE',
  VERIFICATION_FAILED = 'VERIFICATION_FAILED',
  ASSET_NOT_REGISTERED = 'ASSET_NOT_REGISTERED',
  STALE_DATA = 'STALE_DATA',
  INVALID_SIGNATURE = 'INVALID_SIGNATURE',
  DISPUTE_ALREADY_EXISTS = 'DISPUTE_ALREADY_EXISTS',
  INSUFFICIENT_BOND = 'INSUFFICIENT_BOND',
  INVALID_DISPUTE_STATUS = 'INVALID_DISPUTE_STATUS',
  BOND_NOT_REFUNDABLE = 'BOND_NOT_REFUNDABLE',
  CUSTODIAN_NOT_WHITELISTED = 'CUSTODIAN_NOT_WHITELISTED',
  INVALID_VERIFICATION_TYPE = 'INVALID_VERIFICATION_TYPE',
  PROOF_HASH_MISMATCH = 'PROOF_HASH_MISMATCH',
  ATTESTATION_EXPIRED = 'ATTESTATION_EXPIRED',
  MULTI_SIG_THRESHOLD_NOT_MET = 'MULTI_SIG_THRESHOLD_NOT_MET',
  INVALID_MERKLE_PROOF = 'INVALID_MERKLE_PROOF',
  ZK_VERIFICATION_FAILED = 'ZK_VERIFICATION_FAILED',
  INSURANCE_CLAIM_FAILED = 'INSURANCE_CLAIM_FAILED',
  ATTESTATION_NOT_FOUND = 'ATTESTATION_NOT_FOUND',
  ORACLE_NOT_FOUND = 'ORACLE_NOT_FOUND',

  // Asset class errors (1-10)
  INVALID_LOCATION = 'INVALID_LOCATION',
  INVALID_PURITY_GRADE = 'INVALID_PURITY_GRADE',
  INVALID_DUE_DATE = 'INVALID_DUE_DATE',
  INVALID_CREDIT_RATING = 'INVALID_CREDIT_RATING',
  INVALID_PROVENANCE = 'INVALID_PROVENANCE',
  INVALID_VINTAGE = 'INVALID_VINTAGE',
  INVALID_REGULATION_FRAMEWORK = 'INVALID_REGULATION_FRAMEWORK',
  INVALID_VERIFICATION_STANDARD = 'INVALID_VERIFICATION_STANDARD',

  // Oracle errors
  ORACLE_ERROR = 'ORACLE_ERROR',

  // Proof errors
  PROOF_NOT_FOUND = 'PROOF_NOT_FOUND',

  // Stellar Horizon errors (Issue #209)
  OP_UNDERFUNDED = 'OP_UNDERFUNDED',
  OP_LOW_RESERVE = 'OP_LOW_RESERVE',
  OP_ALREADY_EXISTS = 'OP_ALREADY_EXISTS',
  OP_NO_TRUST = 'OP_NO_TRUST',
  OP_NOT_AUTHORIZED = 'OP_NOT_AUTHORIZED',
  OP_LINE_FULL = 'OP_LINE_FULL',
  OP_NO_ISSUER = 'OP_NO_ISSUER',
  TX_BAD_AUTH = 'TX_BAD_AUTH',
  TX_INSUFFICIENT_FEE = 'TX_INSUFFICIENT_FEE',
  TX_TOO_EARLY = 'TX_TOO_EARLY',
  TX_TOO_LATE = 'TX_TOO_LATE',
  TX_MALFORMED = 'TX_MALFORMED',
  TX_NO_SOURCE_ACCOUNT = 'TX_NO_SOURCE_ACCOUNT',
  TX_NO_ACCOUNT = 'TX_NO_ACCOUNT',
  TX_INSUFFICIENT_BALANCE = 'TX_INSUFFICIENT_BALANCE',
  TX_BAD_SEQ = 'TX_BAD_SEQ',
  TX_MEMO_TOO_LONG = 'TX_MEMO_TOO_LONG',

  // Simulation errors (Issue #208, Issue #394)
  SIMULATION_FAILED = 'SIMULATION_FAILED',
  SIMULATION_NO_RESULT = 'SIMULATION_NO_RESULT',
  SIMULATION_CONTRACT_ERROR = 'SIMULATION_CONTRACT_ERROR',
  SIMULATION_HOST_ERROR = 'SIMULATION_HOST_ERROR',
  SIMULATION_AUTH_ERROR = 'SIMULATION_AUTH_ERROR',
  SIMULATION_RESOURCE_LIMIT = 'SIMULATION_RESOURCE_LIMIT',
  SIMULATION_INVALID_TX = 'SIMULATION_INVALID_TX',

  // Batch transaction errors
  /** Submitted a batch with zero operations. */
  BATCH_EMPTY = 'BATCH_EMPTY',
  /** One or more operations in the batch failed; Stellar reverted all of them. */
  BATCH_PARTIAL_FAILURE = 'BATCH_PARTIAL_FAILURE',
  /** The batch exceeds the maximum number of allowed operations. */
  BATCH_SIZE_EXCEEDED = 'BATCH_SIZE_EXCEEDED',
}

// Utility Types
export interface PaginatedResult<T> {
  data: T[];
  cursor?: string;
  hasMore: boolean;
  limit: number;
}

export interface Statistics {
  totalAssets: number;
  totalVolume24h: string;
  totalMarketCap: string;
  activeOrders: number;
  activeDistributions: number;
  verifiedAssets: number;
}

export interface Portfolio {
  assets: AssetHolding[];
  totalValue: string;
  totalDividends: string;
  votingPower: string;
}

export interface AssetHolding {
  asset: AssetInfo;
  balance: Balance;
  value: string;
  percentage: number;
  dividends: string;
}

// API Response Types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: RWASDKError;
  pagination?: {
    page: number;
    limit: number;
    total: number;
    hasMore: boolean;
  };
}

// Webhook Types
export interface WebhookEvent {
  id: string;
  type: string;
  timestamp: Date;
  data: any;
  signature: string;
}

export interface WebhookConfig {
  url: string;
  secret: string;
  events: string[];
  active: boolean;
}

// ---------------------------------------------------------------------------
// BigInt JSON serialization (Issue #193)
// ---------------------------------------------------------------------------
//
// `JSON.stringify` throws on `bigint` values. These helpers make BigInt safe to
// send over a JSON API and to parse back losslessly.
//
// Two modes:
//   1. Plain-string mode (`bigIntReplacer`) — every BigInt becomes a decimal
//      string. Use for external API responses where the consumer treats large
//      integers as strings. Round-tripping requires knowing which fields are
//      BigInt (see `createBigIntReviver`).
//   2. Tagged mode (`stringifyJSON` / `parseJSON`) — every BigInt becomes
//      `{"$bigint":"<decimal>"}`, which `parseJSON` restores to a real BigInt.
//      Use for internal persistence / caches that must round-trip exactly.

/** Marker key used by the tagged serialization format. */
export const BIGINT_TAG = '$bigint' as const;

export interface TaggedBigInt {
  [BIGINT_TAG]: string;
}

export function isTaggedBigInt(value: unknown): value is TaggedBigInt {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as any)[BIGINT_TAG] === 'string' &&
    Object.keys(value as any).length === 1
  );
}

/**
 * `JSON.stringify` replacer that renders every `bigint` as a decimal string.
 * Also normalises `BigInt`-like objects (e.g. `bignumber.js`) via `toString()`
 * when they expose an `isBigNumber`/`_isBigNumber` flag.
 */
export function bigIntReplacer(_key: string, value: any): any {
  if (typeof value === 'bigint') return value.toString();
  if (
    value &&
    typeof value === 'object' &&
    (value._isBigNumber === true || value.isBigNumber === true) &&
    typeof value.toString === 'function'
  ) {
    return value.toString();
  }
  return value;
}

/**
 * `JSON.stringify` replacer for the tagged format: `bigint` -> `{$bigint: "n"}`.
 */
export function taggedBigIntReplacer(_key: string, value: any): any {
  return typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value;
}

/**
 * `JSON.parse` reviver for the tagged format: `{$bigint: "n"}` -> `bigint`.
 */
export function bigIntReviver(_key: string, value: any): any {
  return isTaggedBigInt(value) ? BigInt(value[BIGINT_TAG]) : value;
}

const BIGINT_STRING_RE = /^-?\d+$/;

/**
 * Build a `JSON.parse` reviver that converts the string value of the named keys
 * back into `bigint`. Use with output produced by {@link bigIntReplacer} when
 * the BigInt-bearing field names are known.
 *
 * @param keys Field names whose string values should become BigInt.
 * @param options.onlyUnsafe Only convert when the number exceeds
 *        `Number.MAX_SAFE_INTEGER` (default: false — always convert).
 */
export function createBigIntReviver(
  keys: Iterable<string>,
  options: { onlyUnsafe?: boolean } = {}
): (key: string, value: any) => any {
  const keySet = new Set(keys);
  return (key: string, value: any) => {
    if (isTaggedBigInt(value)) return BigInt(value[BIGINT_TAG]);
    if (typeof value === 'string' && keySet.has(key) && BIGINT_STRING_RE.test(value)) {
      if (options.onlyUnsafe && Number.isSafeInteger(Number(value))) return value;
      return BigInt(value);
    }
    return value;
  };
}

/**
 * Recursively convert every `bigint` in a value to a decimal string. Handles
 * nested objects, arrays, `Map` and `Set`. Non-mutating.
 */
export function serializeBigInts<T = any>(input: T): any {
  if (typeof input === 'bigint') return input.toString();
  if (Array.isArray(input)) return input.map((v) => serializeBigInts(v));
  if (input instanceof Map) {
    const out: Record<string, any> = {};
    for (const [k, v] of input) out[String(k)] = serializeBigInts(v);
    return out;
  }
  if (input instanceof Set) return [...input].map((v) => serializeBigInts(v));
  if (input && typeof input === 'object') {
    if (input instanceof Date) return input;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(input)) out[k] = serializeBigInts(v);
    return out;
  }
  return input;
}

/**
 * `JSON.stringify` with lossless BigInt support (tagged format).
 */
export function stringifyJSON(value: any, space?: string | number): string {
  return JSON.stringify(value, taggedBigIntReplacer, space);
}

/**
 * `JSON.parse` that restores BigInt values written by {@link stringifyJSON}.
 */
export function parseJSON<T = any>(text: string): T {
  return JSON.parse(text, bigIntReviver) as T;
}

// ─── Event Streaming Types ────────────────────────────────────────────────────

export type StreamEventType =
  | 'Transfer'
  | 'Trade'
  | 'DividendClaim'
  | 'KYCUpdate'
  | 'CustodyAttestation';

export interface StreamEvent<T = Record<string, any>> {
  id?: string;
  type: StreamEventType;
  timestamp?: number;
  ledger?: number;
  contractId?: string;
  tokenAddress?: string;
  userAddress?: string;
  txHash?: string;
  data: T;
  [key: string]: any;
}

export interface EventFilter {
  contractId?: string;
  address?: string;
  tokenAddress?: string;
  userAddress?: string;
  predicate?: (event: StreamEvent) => boolean;
  [key: string]: any;
}

export interface EventStreamConfig {
  url: string;
  autoReconnect?: boolean;
  reconnectIntervalMs?: number;
  maxReconnectIntervalMs?: number;
  maxReconnectAttempts?: number;
  reconnectBackoffMultiplier?: number;
  heartbeatIntervalMs?: number;
  heartbeatTimeoutMs?: number;
  WebSocketImpl?: WebSocketConstructor;
  [key: string]: any;
}

export type EventStreamStatus =
  | 'idle'
  | 'open'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'closed';

export interface EventStreamState {
  status: EventStreamStatus;
  url: string;
  reconnectAttempts: number;
  subscriptionCount: number;
  lastMessageAt?: number;
  [key: string]: any;
}

export interface EventStreamLifecycleEvent {
  type: 'open' | 'close' | 'error' | 'reconnecting' | 'reconnected' | 'stale';
  timestamp?: number;
  attempt?: number;
  delayMs?: number;
  error?: unknown;
  code?: number;
  reason?: string;
  [key: string]: any;
}

export interface MinimalWebSocket {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event?: any) => void) | null;
  onclose: ((event?: any) => void) | null;
  onerror: ((event?: any) => void) | null;
  onmessage: ((event: { data: any }) => void) | null;
  addEventListener?: (type: string, listener: (...args: any[]) => void) => void;
  removeEventListener?: (type: string, listener: (...args: any[]) => void) => void;
}

export type WebSocketConstructor = new (url: string, protocols?: string | string[]) => MinimalWebSocket;
