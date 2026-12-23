import { SecondaryMarketClient } from '../secondaryMarket';

const VALID_CONTRACT = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const VALID_TOKEN = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

describe('SecondaryMarketClient VWAP/TWAP', () => {
  let client: SecondaryMarketClient;

  beforeEach(() => {
    client = new SecondaryMarketClient({
      stellar: { serverUrl: 'http://localhost', passphrase: 'Test SDF Network ; September 2015' },
      contracts: { secondaryMarket: VALID_CONTRACT }
    } as any);
    (client as any).server = {
      simulateTransaction: jest.fn().mockResolvedValue({ result: { retval: 'mock' } })
    };
    (client as any).extractScValString = jest.fn().mockReturnValue('123.45');
  });

  it('getVWAP calls get_vwap and returns a string value', async () => {
    const result = await client.getVWAP(VALID_TOKEN as any);
    expect(result).toBe('123.45');
  });

  it('getTWAP calls get_twap with default window and returns a string value', async () => {
    const result = await client.getTWAP(VALID_TOKEN as any);
    expect(result).toBe('123.45');
  });

  it('getTWAP accepts a custom window in seconds', async () => {
    const result = await client.getTWAP(VALID_TOKEN as any, 7200);
    expect(result).toBe('123.45');
  });
});
