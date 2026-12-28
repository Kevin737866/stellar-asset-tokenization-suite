import { DividendClient } from '../dividendClient';

const CLAIMER = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';
const DIVIDEND_CONTRACT = CLAIMER;

describe('DividendClient.claimAllDividends', () => {
  let client: DividendClient;
  let mockContractCall: any;
  let mockServer: any;

  beforeEach(() => {
    mockContractCall = jest.fn().mockReturnValue({ toXDR: () => 'mock-op-xdr' });
    mockServer = {
      getAccount: jest.fn().mockResolvedValue({
        accountId: () => CLAIMER,
        sequenceNumber: () => '1',
        incrementSequenceNumber: () => {},
      }),
      sendTransaction: jest.fn()
    };
    client = new DividendClient({
      stellar: { passphrase: 'Test SDF Network ; September 2015', serverUrl: 'http://localhost' },
      contracts: {
        assetFactory: DIVIDEND_CONTRACT,
        complianceRegistry: DIVIDEND_CONTRACT,
        dividendDistributor: DIVIDEND_CONTRACT,
        secondaryMarket: DIVIDEND_CONTRACT,
        custodyValidator: DIVIDEND_CONTRACT,
      },
    } as any);
    (client as any).contract = { call: mockContractCall };
    (client as any).server = mockServer;
    (client as any).signTransaction = jest.fn().mockResolvedValue('signed-tx');
    (client as any).extractClaimedAmounts = jest.fn();
  });

  it('claims full batch: returns claimed amount for every distribution', async () => {
    (client as any).extractClaimedAmounts.mockReturnValue([100, 200, 300]);
    mockServer.sendTransaction.mockResolvedValue({ status: 'SUCCESS', hash: 'tx1' });

    const result = await client.claimAllDividends(CLAIMER as any);

    expect(mockContractCall).toHaveBeenCalledWith('claim_all_dividends', expect.anything());
    expect(result.claimedAmounts).toEqual([100, 200, 300]);
    expect(result.transactionHash).toBe('tx1');
  });

  it('claims partial batch: some distributions already claimed or expired return 0', async () => {
    (client as any).extractClaimedAmounts.mockReturnValue([150, 0, 0, 400]);
    mockServer.sendTransaction.mockResolvedValue({ status: 'SUCCESS', hash: 'tx2' });

    const result = await client.claimAllDividends(CLAIMER as any);

    expect(result.claimedAmounts).toEqual([150, 0, 0, 400]);
    expect(result.claimedAmounts.filter((a) => Number(a) === 0).length).toBe(2);
  });

  it('claims empty batch: no eligible distributions returns empty array', async () => {
    (client as any).extractClaimedAmounts.mockReturnValue([]);
    mockServer.sendTransaction.mockResolvedValue({ status: 'SUCCESS', hash: 'tx3' });

    const result = await client.claimAllDividends(CLAIMER as any);

    expect(result.claimedAmounts).toEqual([]);
  });

  it('throws when the transaction fails', async () => {
    mockServer.sendTransaction.mockResolvedValue({ status: 'ERROR', error: 'boom' });

    await expect(client.claimAllDividends(CLAIMER as any)).rejects.toThrow();
  });
});
