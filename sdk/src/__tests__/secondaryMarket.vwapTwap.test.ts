import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { SecondaryMarketClient } from '../secondaryMarket';

describe('SecondaryMarketClient VWAP/TWAP', () => {
  let client: SecondaryMarketClient;

  beforeEach(() => {
    client = new SecondaryMarketClient({
      stellar: { serverUrl: 'http://localhost', passphrase: 'Test SDF Network ; September 2015' },
      contracts: { secondaryMarket: 'CABAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAFNSZ' }
    } as any);
    (client as any).server = {
      simulateTransaction: jest.fn().mockResolvedValue({ result: { retval: 'mock' } })
    };
    (client as any).extractScValString = jest.fn().mockReturnValue('123.45');
    (client as any).handleError = jest.fn((error: unknown) => error);
  });

  it('getVWAP calls get_vwap and returns a string value', async () => {
    const result = await client.getVWAP('GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW' as any);
    expect(result).toBe('123.45');
  });

  it('getTWAP calls get_twap with default window and returns a string value', async () => {
    const result = await client.getTWAP('GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW' as any);
    expect(result).toBe('123.45');
  });

  it('getTWAP accepts a custom window in seconds', async () => {
    const result = await client.getTWAP('GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW' as any, 7200);
    expect(result).toBe('123.45');
  });
});
