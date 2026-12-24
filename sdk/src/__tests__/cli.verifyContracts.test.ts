/**
 * Regression tests for the verify-contracts CLI command (issue #416).
 *
 * Covers success, missing/invalid configured addresses, malformed files and
 * boundary inputs. The command is read-only: failures never mutate state or
 * touch the network.
 */

const mockLoadAccount = jest.fn();
const mockSubmitTransaction = jest.fn();
const mockTriggerInsuranceClaim = jest.fn();

jest.mock('../custody', () => ({
  CustodyClient: jest.fn().mockImplementation(() => ({
    verifyAssetBacking: jest.fn(),
    triggerInsuranceClaim: mockTriggerInsuranceClaim,
  })),
}));

jest.mock('../typeGenerator', () => ({
  runTypeGenerator: jest.fn(),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  CONTRACT_ADDRESS_ENV_VARS,
  CliDeps,
  parseContractAddressFile,
  runCli,
  verifyConfiguredContractAddresses,
} from '../cli';

const ADDRESS_A = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const ADDRESS_B = 'CABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';
const ALL_VALID: Record<string, string> = Object.fromEntries(
  Object.values(CONTRACT_ADDRESS_ENV_VARS).map((envVar, i) => [
    envVar,
    i % 2 === 0 ? ADDRESS_A : ADDRESS_B,
  ])
);

const horizonDeps: CliDeps = {
  createHorizonServer: () => ({
    loadAccount: mockLoadAccount,
    submitTransaction: mockSubmitTransaction,
  }),
};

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
  for (const envVar of Object.values(CONTRACT_ADDRESS_ENV_VARS)) {
    delete process.env[envVar];
  }
});

afterEach(() => {
  for (const envVar of Object.values(CONTRACT_ADDRESS_ENV_VARS)) {
    delete process.env[envVar];
  }
});

function writeTempFile(name: string, content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rwa-cli-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

describe('verifyConfiguredContractAddresses()', () => {
  it('reports all configured addresses as valid', () => {
    const result = verifyConfiguredContractAddresses(ALL_VALID, 'testnet', 'process.env');

    expect(result.valid).toBe(true);
    expect(result.contracts).toHaveLength(Object.keys(CONTRACT_ADDRESS_ENV_VARS).length);
    expect(result.contracts.every((c) => c.valid)).toBe(true);
  });

  it('accepts contract names as keys in addition to env var names', () => {
    const byName: Record<string, string> = {
      ASSET_FACTORY: ADDRESS_A,
      COMPLIANCE_REGISTRY: ADDRESS_B,
      DIVIDEND_DISTRIBUTOR: ADDRESS_A,
      SECONDARY_MARKET: ADDRESS_B,
      CUSTODY_VALIDATOR: ADDRESS_A,
      RWA_TOKEN: ADDRESS_B,
    };
    expect(verifyConfiguredContractAddresses(byName, 'testnet', 'file').valid).toBe(true);
  });

  it('flags missing addresses', () => {
    const partial = { ...ALL_VALID };
    delete partial.ASSET_FACTORY_ADDRESS;

    const result = verifyConfiguredContractAddresses(partial, 'testnet', 'process.env');
    const factory = result.contracts.find((c) => c.contract === 'ASSET_FACTORY')!;

    expect(result.valid).toBe(false);
    expect(factory.valid).toBe(false);
    expect(factory.address).toBeNull();
    expect(factory.error).toBe('missing address');
  });

  it('flags empty-string addresses as missing', () => {
    const result = verifyConfiguredContractAddresses(
      { ...ALL_VALID, CUSTODY_VALIDATOR_ADDRESS: '   ' },
      'testnet',
      'process.env'
    );
    const custody = result.contracts.find((c) => c.contract === 'CUSTODY_VALIDATOR')!;

    expect(result.valid).toBe(false);
    expect(custody.error).toBe('missing address');
  });

  it('flags malformed addresses (wrong length, lowercase, bad characters)', () => {
    for (const bad of ['short', 'a'.repeat(56), 'G'.repeat(57), `${'G'.repeat(55)}-`]) {
      const result = verifyConfiguredContractAddresses(
        { ...ALL_VALID, ASSET_FACTORY_ADDRESS: bad },
        'testnet',
        'process.env'
      );
      const factory = result.contracts.find((c) => c.contract === 'ASSET_FACTORY')!;
      expect(result.valid).toBe(false);
      expect(factory.valid).toBe(false);
      expect(factory.address).toBe(bad);
      expect(factory.error).toContain('56-character');
    }
  });
});

describe('parseContractAddressFile()', () => {
  it('parses .env syntax with comments, export and quotes', () => {
    const parsed = parseContractAddressFile(
      [
        '# comment',
        '',
        `ASSET_FACTORY_ADDRESS=${ADDRESS_A}`,
        `export RWA_TOKEN_ADDRESS="${ADDRESS_B}"`,
        `CUSTODY_VALIDATOR_ADDRESS='${ADDRESS_A}'`,
      ].join('\n')
    );
    expect(parsed).toEqual({
      ASSET_FACTORY_ADDRESS: ADDRESS_A,
      RWA_TOKEN_ADDRESS: ADDRESS_B,
      CUSTODY_VALIDATOR_ADDRESS: ADDRESS_A,
    });
  });

  it('parses JSON object files', () => {
    const parsed = parseContractAddressFile(JSON.stringify({ ASSET_FACTORY_ADDRESS: ADDRESS_A }));
    expect(parsed).toEqual({ ASSET_FACTORY_ADDRESS: ADDRESS_A });
  });

  it('rejects empty files, malformed JSON and malformed lines', () => {
    expect(() => parseContractAddressFile('   ')).toThrow('empty');
    expect(() => parseContractAddressFile('{ not json')).toThrow('Invalid JSON');
    expect(() => parseContractAddressFile('[]')).toThrow('must be an object');
    expect(() => parseContractAddressFile('NOT_A_PAIR')).toThrow('Invalid line');
  });
});

describe('runCli() verify-contracts', () => {
  it('returns 0 when every address is valid in process.env', async () => {
    Object.assign(process.env, ALL_VALID);

    const code = await runCli(['verify-contracts', '--network', 'testnet'], horizonDeps);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain('All 6 configured contract addresses are valid');
    expect(mockLoadAccount).not.toHaveBeenCalled();
    expect(mockTriggerInsuranceClaim).not.toHaveBeenCalled();
  });

  it('reads addresses from an env file and returns 0', async () => {
    const file = writeTempFile(
      '.env.testnet',
      Object.entries(ALL_VALID)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')
    );

    const code = await runCli(['verify-contracts', '--env-file', file]);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain(file);
  });

  it('returns 2 when addresses are missing from process.env', async () => {
    const code = await runCli(['verify-contracts'], horizonDeps);

    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('6 of 6 configured contract address(es) are missing or invalid');
    expect(logLines.join('\n')).toContain('❌ ASSET_FACTORY');
  });

  it('returns 2 for an invalid address in an address file', async () => {
    const file = writeTempFile(
      'addresses.json',
      JSON.stringify({ ...ALL_VALID, ASSET_FACTORY_ADDRESS: 'bad' })
    );

    const code = await runCli(['verify-contracts', '--addresses', file]);

    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('1 of 6 configured contract address(es) are missing or invalid');
  });

  it('returns 2 for an unsupported network', async () => {
    Object.assign(process.env, ALL_VALID);
    const code = await runCli(['verify-contracts', '--network', 'devnet']);
    expect(code).toBe(2);
  });

  it('returns 2 for a missing address file without changing state', async () => {
    const code = await runCli(['verify-contracts', '--env-file', '/tmp/does-not-exist-rwa-env']);
    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('Cannot read contract address file');
  });

  it('returns 2 when the file flag has no path', async () => {
    const code = await runCli(['verify-contracts', '--env-file']);
    expect(code).toBe(2);
    expect(errorLines.join('\n')).toContain('Missing file path');
  });

  it('returns 0 for --help', async () => {
    const code = await runCli(['verify-contracts', '--help']);
    expect(code).toBe(0);
    // Top-level --help is handled before command dispatch, as for other commands.
    expect(logLines.join('\n')).toContain('Stellar RWA Suite CLI');
  });
});
