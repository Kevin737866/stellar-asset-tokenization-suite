import { InvalidParametersError } from './errors';

/**
 * Typed list of SDK capabilities that callers can query at runtime.
 * (Issue #396)
 */
export enum SDKCapability {
  ASSET_FACTORY = 'asset_factory',
  RWA_TOKEN = 'rwa_token',
  COMPLIANCE_REGISTRY = 'compliance_registry',
  DIVIDEND_DISTRIBUTOR = 'dividend_distributor',
  SECONDARY_MARKET = 'secondary_market',
  CUSTODY_VALIDATOR = 'custody_validator',
  BATCH_TRANSACTIONS = 'batch_transactions',
  FEE_BUMP = 'fee_bump',
  IDEMPOTENCY = 'idempotency',
  TRANSACTION_SIMULATION = 'transaction_simulation',
  GAS_ESTIMATION = 'gas_estimation',
  RETRY_BACKOFF = 'retry_backoff',
  BIGINT_JSON = 'bigint_json',
  SEQUENCE_NUMBER_SERIALIZATION = 'sequence_number_serialization',
  TRANSACTION_TIMEOUT_RECOVERY = 'transaction_timeout_recovery',
}

export interface CapabilitySupport {
  /** Stable capability identifier. */
  capability: SDKCapability;
  /** Whether this SDK build supports the capability. */
  supported: boolean;
  /** Human-readable description of the capability. */
  description: string;
}

export interface SdkCapabilityReport {
  /** Package version of the SDK. */
  sdkVersion: string;
  /** API compatibility level for this SDK. */
  apiVersion: number;
  /** Optional network name when queried from a configured SDK instance. */
  network?: string;
  /** One entry per known capability. */
  capabilities: CapabilitySupport[];
  /** Convenience list of all supported capability identifiers. */
  supported: SDKCapability[];
}

export const SDK_VERSION = '0.1.0';
export const SDK_API_VERSION = 1;

const CAPABILITY_DEFINITIONS: ReadonlyArray<{
  capability: SDKCapability;
  supported: boolean;
  description: string;
}> = [
  {
    capability: SDKCapability.ASSET_FACTORY,
    supported: true,
    description: 'Deploy and manage tokenized assets through the asset factory.',
  },
  {
    capability: SDKCapability.RWA_TOKEN,
    supported: true,
    description: 'Interact with RWA token contracts (balances, transfers, locks).',
  },
  {
    capability: SDKCapability.COMPLIANCE_REGISTRY,
    supported: true,
    description: 'Register users and enforce KYC/compliance rules.',
  },
  {
    capability: SDKCapability.DIVIDEND_DISTRIBUTOR,
    supported: true,
    description: 'Create and claim dividend distributions.',
  },
  {
    capability: SDKCapability.SECONDARY_MARKET,
    supported: true,
    description: 'Place, cancel and fill orders on the secondary market.',
  },
  {
    capability: SDKCapability.CUSTODY_VALIDATOR,
    supported: true,
    description: 'Submit and verify custody proofs and attestations.',
  },
  {
    capability: SDKCapability.BATCH_TRANSACTIONS,
    supported: true,
    description: 'Build and submit atomic multi-operation transactions.',
  },
  {
    capability: SDKCapability.FEE_BUMP,
    supported: true,
    description: 'Opt-in fee-bump transaction wrapping and submission.',
  },
  {
    capability: SDKCapability.IDEMPOTENCY,
    supported: true,
    description: 'Caller-keyed duplicate-submission protection.',
  },
  {
    capability: SDKCapability.TRANSACTION_SIMULATION,
    supported: true,
    description: 'Pre-flight transaction simulation and validation.',
  },
  {
    capability: SDKCapability.GAS_ESTIMATION,
    supported: true,
    description: 'Estimate operation fees before submission.',
  },
  {
    capability: SDKCapability.RETRY_BACKOFF,
    supported: true,
    description: 'Retry transient failures with exponential backoff.',
  },
  {
    capability: SDKCapability.BIGINT_JSON,
    supported: true,
    description: 'Lossless BigInt serialization and parsing helpers.',
  },
  {
    capability: SDKCapability.SEQUENCE_NUMBER_SERIALIZATION,
    supported: true,
    description: 'Serialize sequence-number allocation for concurrent submissions.',
  },
  {
    capability: SDKCapability.TRANSACTION_TIMEOUT_RECOVERY,
    supported: true,
    description: 'Explicit transaction timeout errors and recovery guidance.',
  },
];

/**
 * Return the full capability report for this SDK build.
 * (Issue #396)
 */
export function getSdkCapabilities(network?: string): SdkCapabilityReport {
  const capabilities = CAPABILITY_DEFINITIONS.map((entry) => ({ ...entry }));
  return {
    sdkVersion: SDK_VERSION,
    apiVersion: SDK_API_VERSION,
    ...(network ? { network } : {}),
    capabilities,
    supported: capabilities.filter((c) => c.supported).map((c) => c.capability),
  };
}

/**
 * Query support details for one capability.
 *
 * @throws {InvalidParametersError} when the capability is not a known SDK capability.
 */
export function querySdkCapability(capability: SDKCapability | string): CapabilitySupport {
  if (typeof capability !== 'string' || capability.trim().length === 0) {
    throw new InvalidParametersError('capability must be a non-empty SDK capability identifier');
  }
  const found = CAPABILITY_DEFINITIONS.find((entry) => entry.capability === capability);
  if (!found) {
    throw new InvalidParametersError(`Unknown SDK capability: ${capability}`);
  }
  return { ...found };
}

/**
 * Return whether a capability is supported.
 *
 * @throws {InvalidParametersError} when the capability is not a known SDK capability.
 */
export function supportsSdkCapability(capability: SDKCapability | string): boolean {
  return querySdkCapability(capability).supported;
}
