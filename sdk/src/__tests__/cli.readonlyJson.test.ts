/**
 * Regression tests for machine-readable JSON output on read-only CLI
 * commands (issue #408).
 *
 * `verify-contracts --json` and `generate-types --json` print exactly one JSON
 * document to stdout. Human-readable output is unchanged without `--json`.
 * Failures print a structured error to stderr and keep the exit codes.
 */

const mockLoadAccount = jest.fn();
const mockSubmitTransaction = jest.fn();

jest.mock('../custody', () => ({
  CustodyClient: jest.fn().mockImplementation(() => ({
    verifyAssetBacking: jest.fn(),
    triggerInsuranceClaim: jest.fn(),
  })),
}));

jest.mock('../typeGenerator', () => ({
  runTypeGenerator: jest.fn(),
}));

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { runTypeGenerator } from '../typeGenerator';
import {
  CONTRACT_ADDRESS_ENV_VARS,
  CliDeps,
  runCli,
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
let warnLines: string[];
let errorLines: string[];

beforeAll(() => {
  jest.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
    logLines.push(args.join(' '));
  });
  jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
    warnLines.push(args.join(' '));
  });
  jest.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errorLines.push(args.join(' '));
  });
});

afterAll(() => {
  jest.restoreAllMocks();
});

beforeEach(() => {
  logLines = [];
  warnLines = [];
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rwa-cli-json-'));
  const file = path.join(dir, name);
  fs.writeFileSync(file, content, 'utf8');
  return file;
}

describe('verify-contracts --json', () => {
  it('prints exactly one JSON document with the verification report', async () => {
    const file = writeTempFile(
      '.env.testnet',
      Object.entries(ALL_VALID)
        .map(([k, v]) => `${k}=${v}`)
        .join('\n')
    );

    const code = await runCli(['verify-contracts', '--env-file', file, '--json'], horizonDeps);

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    expect(errorLines).toHaveLength(0);
    const parsed = JSON.parse(logLines[0]);
    expect(parsed).toMatchObject({
      ok: true,
      command: 'verify-contracts',
      network: 'testnet',
      source: file,
      valid: true,
    });
    expect(parsed.contracts).toHaveLength(Object.keys(CONTRACT_ADDRESS_ENV_VARS).length);
    expect(
      parsed.contracts.every((c: { valid: boolean }) => c.valid === true)
    ).toBe(true);
    expect(mockLoadAccount).not.toHaveBeenCalled();
  });

  it('returns 2 with a structured error and no stdout when addresses are missing', async () => {
    const code = await runCli(['verify-contracts', '--json'], horizonDeps);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    const parsed = JSON.parse(errorLines.join('\n'));
    expect(parsed).toMatchObject({ ok: false, exitCode: 2 });
    expect(parsed.error).toContain('missing or invalid');
  });

  it('returns 2 with a structured error for an invalid address file', async () => {
    const file = writeTempFile(
      'addresses.json',
      JSON.stringify({ ...ALL_VALID, RWA_TOKEN_ADDRESS: 'bad' })
    );

    const code = await runCli(['verify-contracts', '--env-file', file, '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 2 });
  });

  it('returns 2 with a structured error for an unsupported network', async () => {
    Object.assign(process.env, ALL_VALID);
    const code = await runCli(['verify-contracts', '--network', 'devnet', '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 2 });
  });

  it('keeps human-readable output when --json is absent', async () => {
    Object.assign(process.env, ALL_VALID);
    const code = await runCli(['verify-contracts', '--network', 'testnet']);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain('All 6 configured contract addresses are valid');
    expect(logLines.some((line) => line.startsWith('{'))).toBe(false);
  });
});

describe('generate-types --json', () => {
  const generatorResult = {
    code: 'export interface Example {}\n',
    warnings: ['collision warning'],
    declaredTypes: ['Example', 'ExampleClient'],
    outFile: undefined,
    written: false,
    schemasLoaded: 1,
  };

  it('prints exactly one JSON document with the generator result', async () => {
    (runTypeGenerator as jest.Mock).mockResolvedValueOnce(generatorResult);

    const code = await runCli(['generate-types', '--schema', 'schema.json', '--json']);

    expect(code).toBe(0);
    expect(logLines).toHaveLength(1);
    expect(errorLines).toHaveLength(0);
    expect(warnLines).toHaveLength(0);
    expect(JSON.parse(logLines[0])).toEqual({
      ok: true,
      command: 'generate-types',
      schemasLoaded: 1,
      declaredTypes: ['Example', 'ExampleClient'],
      warnings: ['collision warning'],
      outFile: null,
      written: false,
      dryRun: false,
      code: 'export interface Example {}\n',
    });
  });

  it('reports dry-run and missing output file in the JSON object', async () => {
    (runTypeGenerator as jest.Mock).mockResolvedValueOnce(generatorResult);

    const code = await runCli([
      'generate-types',
      '--schema',
      'schema.json',
      '--out',
      'types.ts',
      '--dry-run',
      '--json',
    ]);

    expect(code).toBe(0);
    expect(JSON.parse(logLines[0])).toMatchObject({
      ok: true,
      outFile: 'types.ts',
      written: false,
      dryRun: true,
    });
    expect((runTypeGenerator as jest.Mock).mock.calls[0][0]).toMatchObject({
      dryRun: true,
      outFile: 'types.ts',
    });
  });

  it('returns 2 with a structured error when no input is given', async () => {
    const code = await runCli(['generate-types', '--json']);

    expect(code).toBe(2);
    expect(logLines).toHaveLength(0);
    expect(runTypeGenerator).not.toHaveBeenCalled();
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 2 });
  });

  it('returns 4 with a structured error when contract schema fetch fails', async () => {
    (runTypeGenerator as jest.Mock).mockRejectedValueOnce(new Error('rpc unavailable'));

    const code = await runCli([
      'generate-types',
      '--contracts',
      ADDRESS_A,
      '--rpc-url',
      'http://localhost:8000',
      '--json',
    ]);

    expect(code).toBe(4);
    expect(logLines).toHaveLength(0);
    expect(JSON.parse(errorLines.join('\n'))).toMatchObject({ ok: false, exitCode: 4 });
  });

  it('keeps human-readable output when --json is absent', async () => {
    (runTypeGenerator as jest.Mock).mockResolvedValueOnce(generatorResult);

    const code = await runCli(['generate-types', '--schema', 'schema.json']);

    expect(code).toBe(0);
    expect(logLines.join('\n')).toContain('Loaded 1 schema(s)');
    expect(logLines.join('\n')).toContain('export interface Example');
    expect(logLines.some((line) => line.startsWith('{'))).toBe(false);
  });
});
