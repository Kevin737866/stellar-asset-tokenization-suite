/**
 * Mock for @stellar/stellar-sdk (not an actual installed package, but imported
 * by custody.ts). Maps to the same mock as stellar-sdk.
 */
export const Horizon = {
  Server: jest.fn().mockImplementation(() => ({
    loadAccount: jest.fn().mockResolvedValue({ balances: [] }),
    submitTransaction: jest.fn().mockResolvedValue({ hash: 'testhash', ledger: 123 }),
  })),
};

export const Networks = {
  TESTNET: 'Test SDF Network ; September 2015',
  PUBLIC: 'Public Global Stellar Network ; September 2015',
};

export const SorobanRpc = {
  Server: jest.fn().mockImplementation(() => ({
    getAccount: jest.fn(),
    prepareTransaction: jest.fn(),
    simulateTransaction: jest.fn(),
    sendTransaction: jest.fn(),
  })),
};

export const Contract = jest.fn().mockImplementation(() => ({
  call: jest.fn().mockReturnValue({ toXDR: () => 'mock-op-xdr' }),
}));

export const TransactionBuilder = jest.fn().mockImplementation(() => ({
  addOperation: jest.fn().mockReturnThis(),
  setTimeout: jest.fn().mockReturnThis(),
  build: jest.fn().mockReturnValue({ sign: jest.fn(), toXDR: () => 'mock-tx' }),
}));

export class Address {
  constructor(private value: string) {}
  toString() {
    return this.value;
  }
  static fromString(value: string) {
    return new Address(value);
  }
  toScVal() {
    return { address: this.value };
  }
}

export class ScInt {
  constructor(private value: number) {}
  toU64() {
    return this.value;
  }
  toI128() {
    return this.value;
  }
}
