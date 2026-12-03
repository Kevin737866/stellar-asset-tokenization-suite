import type { Address } from '@stellar/stellar-sdk';
import type {
  KYCStatus,
  Order,
  OrderBook,
  OrderType,
  Trade,
} from './types';

export interface StellarRWASDK {
  marketClient: {
    getOrderBook(tokenAddress: Address): Promise<OrderBook>;
    getRecentTrades(tokenAddress: Address): Promise<Trade[]>;
    getMarketStats(tokenAddress?: Address): Promise<{ avgPrice: string }>;
    getUserOrders(user: Address): Promise<Order[]>;
    cancelOrder(trader: Address, orderId: number): Promise<string>;
    createBuyOrder(
      trader: Address,
      options: { tokenAddress: Address; amount: string; price: string; expiresAt?: Date },
    ): Promise<{ transactionHash: string; orderId: number }>;
    createSellOrder(
      trader: Address,
      options: { tokenAddress: Address; amount: string; price: string; expiresAt?: Date },
    ): Promise<{ transactionHash: string; orderId: number }>;
    estimateTradingFee(
      orderType: OrderType,
      amount: string,
      price: string,
    ): Promise<{ baseFee: string; tradingFee: string; totalFee: string; feeCurrency: string }>;
  };
  complianceClient: {
    getKYCStatus(user: Address): Promise<KYCStatus>;
    checkTransferLimits(user: Address, amount: string): Promise<boolean>;
    addToBlacklist(admin: Address, address: Address, reason: string): Promise<string>;
    removeFromBlacklist(admin: Address, address: Address): Promise<string>;
    addToWhitelist(admin: Address, address: Address): Promise<string>;
    removeFromWhitelist(admin: Address, address: Address): Promise<string>;
  };
}
