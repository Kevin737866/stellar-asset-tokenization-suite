import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Address } from '@stellar/stellar-sdk';
import type { StellarRWASDK } from '../lib/sdkTypes';
import { OrderType } from '../lib/types';
import type { AssetInfo, OrderBook, Trade, Order } from '../lib/types';
import { useToast, useErrorTranslator } from './Toast';

interface SecondaryMarketProps {
  sdk: StellarRWASDK;
  asset: AssetInfo;
  userAddress: string;
}

const POSITIVE_DECIMAL_PATTERN = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

const isPositiveFiniteNumber = (value: string): boolean => {
  const normalizedValue = value.trim();
  if (!POSITIVE_DECIMAL_PATTERN.test(normalizedValue)) return false;

  const parsedValue = Number(normalizedValue);
  return Number.isFinite(parsedValue) && parsedValue > 0;
};

const isNetworkFailure = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false;

  const code = 'code' in error ? error.code : undefined;
  const message = 'message' in error && typeof error.message === 'string' ? error.message : '';
  return code === 'NETWORK_ERROR' || message.includes('fetch') || message.includes('Network');
};

const getOrderFillStatus = (order: Order) => {
  const total = Number(order.amount);
  const filled = Number(order.filledAmount);
  const remaining = Number(order.remainingAmount);
  const isPartiallyFilled = filled > 0 && remaining > 0;

  return {
    total: order.amount,
    remaining: order.remainingAmount,
    isPartiallyFilled,
    filledPercent: Number.isFinite(total) && total > 0
      ? Math.min(100, Math.round((filled / total) * 100))
      : 0,
    statusLabel: isPartiallyFilled ? 'Partially Filled' : 'Open',
  };
};

const QUOTE_CURRENCY = 'USDC';
const QUOTE_CURRENCY_DECIMALS = 6;

const SecondaryMarket: React.FC<SecondaryMarketProps> = ({ sdk, asset, userAddress }) => {
  const toast = useToast();
  const translateError = useErrorTranslator();

  const [orderBook, setOrderBook] = useState<OrderBook | null>(null);
  const [trades, setTrades] = useState<Trade[]>([]);
  const [vwap, setVwap] = useState<string>('0');
  const [userOrders, setUserOrders] = useState<Order[]>([]);
  const [ordersFetchError, setOrdersFetchError] = useState<string | null>(null);
  const [kycStatus, setKycStatus] = useState<boolean>(false);
  const [dividendHalt] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<{ id: number; message: string } | null>(null);
  const statusMessageSequence = useRef(0);

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isPlacingOrder, setIsPlacingOrder] = useState(false);
  const [cancellingOrderIds, setCancellingOrderIds] = useState<Set<number>>(new Set());
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [isNetworkError, setIsNetworkError] = useState(false);
  const cancellationRequests = useRef<Set<number>>(new Set());
  const cancelledOrderIds = useRef<Set<number>>(new Set());

  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [price, setPrice] = useState<string>('');
  const [amount, setAmount] = useState<string>('');

  const [feePreview, setFeePreview] = useState<{
    baseFee: string;
    tradingFee: string;
    totalFee: string;
    feeCurrency: string;
  } | null>(null);

  const [portfolioPnl, setPortfolioPnl] = useState<string | null>(null);

  const [lastOrderParams, setLastOrderParams] = useState<{
    side: 'buy' | 'sell';
    price: string;
    amount: string;
  } | null>(null);

  const chartData = useMemo(() => {
    if (!trades || trades.length === 0) return [];
    return trades.slice(-20).map((t) => ({
      price: parseFloat(t.price || '0'),
      amount: parseFloat(t.amount || '0'),
      isBuy: t.buyer.toString() === userAddress,
    }));
  }, [trades, userAddress]);

  const chartStats = useMemo(() => {
    if (chartData.length === 0) return { min: 0, max: 0, range: 0 };
    const prices = chartData.map((d) => d.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    return { min, max, range: max - min || 1 };
  }, [chartData]);

  const activeUserOrders = useMemo(
    () => userOrders.filter(order => order.isActive && Number(order.remainingAmount) > 0),
    [userOrders]
  );

  const fetchMarketData = useCallback(async (showToasts: boolean = true) => {
    setFetchError(null);

    try {
      const ob = await sdk.marketClient.getOrderBook(asset.tokenAddress);
      const tr = await sdk.marketClient.getRecentTrades(asset.tokenAddress);
      const marketStats = await sdk.marketClient.getMarketStats(asset.tokenAddress).catch(() => null);
      const kyc = await sdk.complianceClient.getKYCStatus(new Address(userAddress));
      setOrderBook(ob);
      setTrades(tr);
      setVwap(marketStats?.avgPrice ?? '0');
      setKycStatus(kyc.isVerified);
      setFetchError(null);
      setIsNetworkError(false);

      try {
        const orders = await sdk.marketClient.getUserOrders(new Address(userAddress));
        setUserOrders(orders.filter(order =>
          order.isActive &&
          order.tokenAddress.toString() === asset.tokenAddress.toString() &&
          !cancelledOrderIds.current.has(order.orderId)
        ));
        setOrdersFetchError(null);
      } catch (err: unknown) {
        const { title, message } = translateError(err);
        setOrdersFetchError(message);
        if (showToasts) {
          toast.error(title, `Unable to load your active orders. ${message}`);
        }
      }

      if (marketStats && parseFloat(marketStats.avgPrice) > 0) {
        const avgPrice = parseFloat(marketStats.avgPrice);
        const lastPrice = tr.length > 0 ? parseFloat(tr[tr.length - 1].price || '0') : avgPrice;
        const pnl = avgPrice > 0 ? ((lastPrice - avgPrice) / avgPrice) * 100 : 0;
        setPortfolioPnl(`${pnl >= 0 ? '+' : ''}${pnl.toFixed(1)}%`);
      } else {
        setPortfolioPnl(null);
      }
    } catch (err: unknown) {
      const { title, message } = translateError(err);

      if (isNetworkFailure(err)) {
        setIsNetworkError(true);
      }

      setFetchError(message);
      if (showToasts) {
        toast.error(title, message, () => fetchMarketData(true));
      }
    } finally {
      setIsLoadingData(false);
    }
  }, [sdk, asset, userAddress, toast, translateError]);

  const handleCancelOrder = async (order: Order) => {
    if (order.trader.toString() !== userAddress) {
      toast.warning('Unable to Cancel Order', 'You can only cancel orders that belong to your account.');
      return;
    }
    const filledAmount = Number(order.filledAmount);
    const remainingAmount = Number(order.remainingAmount);
    const isPartiallyFilled = filledAmount > 0 && remainingAmount > 0;
    if (
      isPartiallyFilled &&
      !window.confirm(
        `Order #${order.orderId} has already filled ${order.filledAmount} ${asset.symbol}. ` +
        `Cancel the remaining ${order.remainingAmount} ${asset.symbol}?`
      )
    ) {
      return;
    }
    if (
      !order.isActive ||
      cancellationRequests.current.has(order.orderId) ||
      cancelledOrderIds.current.has(order.orderId)
    ) {
      return;
    }

    cancellationRequests.current.add(order.orderId);
    setCancellingOrderIds(new Set(cancellationRequests.current));

    try {
      await sdk.marketClient.cancelOrder(new Address(userAddress), order.orderId);
      cancelledOrderIds.current.add(order.orderId);
      setUserOrders(currentOrders => currentOrders.filter(current => current.orderId !== order.orderId));
      toast.success('Order Cancelled', `Order #${order.orderId} was cancelled successfully.`);
      void fetchMarketData(false);
    } catch (err: unknown) {
      const { title, message } = translateError(err);
      toast.error(title, message);
    } finally {
      cancellationRequests.current.delete(order.orderId);
      setCancellingOrderIds(new Set(cancellationRequests.current));
    }
  };

  const fetchFeePreview = useCallback(async () => {
    if (!isPositiveFiniteNumber(price) || !isPositiveFiniteNumber(amount)) {
      setFeePreview(null);
      return;
    }
    try {
      const fee = await sdk.marketClient.estimateTradingFee(side as OrderType, amount, price);
      setFeePreview(fee);
    } catch {
      setFeePreview(null);
    }
  }, [sdk, side, price, amount]);

  useEffect(() => {
    const timer = setTimeout(fetchFeePreview, 300);
    return () => clearTimeout(timer);
  }, [fetchFeePreview]);

  useEffect(() => {
    fetchMarketData(true);
    const interval = setInterval(() => fetchMarketData(false), 5000);
    return () => clearInterval(interval);
  }, [fetchMarketData]);

  const handlePlaceOrder = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setStatusMessage(null);

    if (!kycStatus) {
      const message =
        'Please complete KYC verification before trading. Visit the compliance page to verify your identity.';
      setStatusMessage({ id: ++statusMessageSequence.current, message });
      toast.warning(
        'KYC Verification Required',
        message
      );
      return;
    }
    if (dividendHalt) {
      const message =
        'Trading is temporarily halted during the dividend record date. Trading will resume automatically.';
      setStatusMessage({ id: ++statusMessageSequence.current, message });
      toast.warning(
        'Trading Halted',
        message
      );
      return;
    }

    if (!isPositiveFiniteNumber(price)) {
      const message = 'Please enter a valid price greater than zero.';
      setStatusMessage({ id: ++statusMessageSequence.current, message });
      toast.warning('Invalid Price', message);
      return;
    }
    if (!isPositiveFiniteNumber(amount)) {
      const message = 'Please enter a valid amount greater than zero.';
      setStatusMessage({ id: ++statusMessageSequence.current, message });
      toast.warning('Invalid Amount', message);
      return;
    }

    const orderParams = { side, price, amount };
    setLastOrderParams(orderParams);
    setStatusMessage(null);
    setIsPlacingOrder(true);

    try {
      const orderOptions = {
        tokenAddress: asset.tokenAddress,
        amount,
        price,
        expiresAt: new Date(Date.now() + 86400 * 7 * 1000),
      };
      const trader = new Address(userAddress);
      if (side === 'buy') {
        await sdk.marketClient.createBuyOrder(trader, orderOptions);
      } else {
        await sdk.marketClient.createSellOrder(trader, orderOptions);
      }

      setStatusMessage({
        id: ++statusMessageSequence.current,
        message: `${side.toUpperCase()} order placed successfully.`,
      });
      toast.success(
        'Order Placed',
        `${side.toUpperCase()} order for ${amount} @ ${price} placed successfully.`
      );
      fetchMarketData();
      setPrice('');
      setAmount('');
      setLastOrderParams(null);
    } catch (err: unknown) {
      const { title, message } = translateError(err);
      setStatusMessage({
        id: ++statusMessageSequence.current,
        message: `Order placement failed: ${title}. ${message}`,
      });
      toast.error(title, message, () => {
        if (lastOrderParams) {
          setSide(lastOrderParams.side);
          setPrice(lastOrderParams.price);
          setAmount(lastOrderParams.amount);
          void handlePlaceOrder();
        }
      });
    } finally {
      setIsPlacingOrder(false);
    }
  };

  const handleRetryFetch = () => {
    setIsLoadingData(true);
    fetchMarketData();
  };

  const handleSideKeyDown = (targetSide: 'buy' | 'sell') => (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSide(targetSide);
    }
  };

  if (isNetworkError && !isLoadingData) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <div className="h-16 w-16 rounded-full bg-red-100 flex items-center justify-center mb-4">
          <span className="text-2xl">🔌</span>
        </div>
        <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200 mb-2">Network Connection Error</h3>
        <p className="text-gray-500 dark:text-gray-400 mb-4 max-w-md">
          Unable to connect to the Stellar network. Please check your internet connection and try again.
        </p>
        <button
          onClick={handleRetryFetch}
          className="bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded-lg flex items-center gap-2 transition-colors"
        >
          <span className="inline-block animate-spin-slow">⟳</span>
          Retry Connection
        </button>
      </div>
    );
  }

  if (isLoadingData) {
    return (
      <div className="p-4 space-y-4">
        <div className="h-8 bg-gray-200 dark:bg-gray-700 animate-pulse rounded w-1/3" />
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="h-64 bg-gray-200 dark:bg-gray-700 animate-pulse rounded" />
          <div className="h-64 bg-gray-200 dark:bg-gray-700 animate-pulse rounded" />
        </div>
        <div className="h-48 bg-gray-200 dark:bg-gray-700 animate-pulse rounded" />
      </div>
    );
  }

  return (
    <div
      className="p-5 text-gray-900 dark:text-gray-100"
      role="region"
      aria-label={`Secondary market for ${asset.symbol}`}
    >
      {statusMessage && (
        <div key={statusMessage.id} role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
          {statusMessage.message}
        </div>
      )}

      <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between border-b border-gray-200 dark:border-gray-700 pb-4 mb-5">
        <h1 className="text-xl font-semibold">{asset.symbol} - Secondary Market</h1>
        <div className="flex items-center gap-3 mt-2 sm:mt-0 text-sm">
          <span className="text-gray-500 dark:text-gray-400" aria-label={`Volume-weighted average price: ${vwap}`}>
            VWAP: {vwap}
          </span>
          <span
            className={`font-medium ${kycStatus ? 'text-green-600' : 'text-red-500'}`}
            aria-label={`KYC status: ${kycStatus ? 'Verified' : 'Required'}`}
            role="status"
          >
            KYC: {kycStatus ? 'Verified' : 'Required'}
          </span>
          {dividendHalt && (
            <span className="bg-yellow-400 text-black px-2 py-0.5 rounded text-xs font-bold" role="alert">
              DIVIDEND HALT
            </span>
          )}
        </div>
      </header>

      {fetchError && !isNetworkError && (
        <div className="bg-red-50 dark:bg-red-950 border border-red-300 dark:border-red-700 rounded-lg p-3 mb-4 flex items-center justify-between">
          <span className="text-red-700 dark:text-red-300 text-sm">{fetchError}</span>
          <button onClick={handleRetryFetch} className="text-red-600 hover:text-red-800 dark:text-red-300 dark:hover:text-white text-sm underline">
            Retry
          </button>
        </div>
      )}

      <main className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="lg:col-span-2 border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden" aria-label="Price chart">
          <h2 className="px-3 py-2 text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase bg-gray-50 dark:bg-gray-800">Price Chart</h2>
          <div className="relative h-72 bg-gray-50 dark:bg-gray-800 flex items-end px-2 pb-2 gap-px" role="img" aria-label={`Price chart for ${asset.symbol}`}>
            {chartData.length === 0 ? (
              <div className="absolute inset-0 flex items-center justify-center text-gray-400 text-sm">
                No trade data available
              </div>
            ) : (
              <>
                <div className="absolute left-0 top-2 bottom-8 w-10 flex flex-col justify-between text-[10px] text-gray-400 pr-1 text-right">
                  <span>{chartStats.max.toFixed(2)}</span>
                  <span>{((chartStats.max + chartStats.min) / 2).toFixed(2)}</span>
                  <span>{chartStats.min.toFixed(2)}</span>
                </div>
                <div className="flex-1 ml-12 flex items-end gap-px h-[calc(100%-2rem)]">
                  {chartData.map((bar, i) => {
                    const heightPct = chartStats.range > 0
                      ? ((bar.price - chartStats.min) / chartStats.range) * 100
                      : 50;
                    const clampedH = Math.max(4, Math.min(100, heightPct));
                    return (
                      <div key={i} className="flex-1 flex flex-col items-center justify-end h-full" title={`${bar.price} - ${bar.amount}`}>
                        <div
                          className={`w-full max-w-3 rounded-t-sm ${bar.isBuy ? 'bg-green-500' : 'bg-red-500'}`}
                          style={{ height: `${clampedH}%`, opacity: 0.7 + (i / chartData.length) * 0.3 }}
                        />
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            <div className="absolute inset-x-12 top-1/2 border-t border-dashed border-blue-400/50 pointer-events-none">
              <span className="absolute -top-3 right-0 text-[10px] text-blue-500 font-medium bg-gray-50 dark:bg-gray-800 px-1">
                VWAP {vwap}
              </span>
            </div>
          </div>
        </section>

        <section className="border border-gray-200 dark:border-gray-700 rounded-lg p-3" aria-label="Order book depth">
          <h2 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-2">Order Book</h2>
          <div className="space-y-1">
            {orderBook?.sellOrders?.length ? orderBook.sellOrders.map((ask, i) => (
              <div key={`ask-${i}`} className="flex justify-between px-2 py-1 text-xs rounded bg-red-50 dark:bg-red-950 border-r-2 border-red-400"
                style={{ width: `${Math.min((Number(ask.amount) / 1000) * 100, 100)}%` }}>
                <span className="text-red-600 dark:text-red-400">{ask.price}</span>
                <span className="text-gray-600 dark:text-gray-400">{ask.amount}</span>
              </div>
            )) : (
              <p className="text-xs text-gray-400 text-center py-3">No asks</p>
            )}
          </div>
          <div className="my-2 border-t border-gray-200 dark:border-gray-700" />
          <div className="space-y-1">
            {orderBook?.buyOrders?.length ? orderBook.buyOrders.map((bid, i) => (
              <div key={`bid-${i}`} className="flex justify-between px-2 py-1 text-xs rounded bg-green-50 dark:bg-green-950 border-r-2 border-green-500"
                style={{ width: `${Math.min((Number(bid.amount) / 1000) * 100, 100)}%` }}>
                <span className="text-green-600 dark:text-green-400">{bid.price}</span>
                <span className="text-gray-600 dark:text-gray-400">{bid.amount}</span>
              </div>
            )) : (
              <p className="text-xs text-gray-400 text-center py-3">No bids</p>
            )}
          </div>
        </section>

        <section className="lg:col-span-2 border border-gray-200 dark:border-gray-700 rounded-lg p-4" aria-label="Place a new order">
          <h2 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-3">Place Order</h2>
          <form onSubmit={handlePlaceOrder} aria-label={`Place a ${side} limit order`} noValidate>
            <div className="flex gap-2 mb-3" role="radiogroup" aria-label="Order side">
              <button
                type="button"
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  side === 'buy'
                    ? 'bg-green-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                }`}
                onClick={() => setSide('buy')}
                onKeyDown={handleSideKeyDown('buy')}
                role="radio"
                aria-checked={side === 'buy'}
              >
                BUY
              </button>
              <button
                type="button"
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  side === 'sell'
                    ? 'bg-red-600 text-white'
                    : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
                }`}
                onClick={() => setSide('sell')}
                onKeyDown={handleSideKeyDown('sell')}
                role="radio"
                aria-checked={side === 'sell'}
              >
                SELL
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
              <div>
                <label htmlFor="market-order-price" className="mb-1 block text-xs text-gray-500 dark:text-gray-400">
                  Price ({QUOTE_CURRENCY})
                </label>
                <input
                  id="market-order-price"
                  type="number"
                  step="any"
                  placeholder="Price"
                  value={price}
                  onChange={e => setPrice(e.target.value)}
                  aria-describedby="market-order-price-precision"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                />
                <p id="market-order-price-precision" className="mt-1 text-xs text-gray-400">
                  Quote currency precision: {QUOTE_CURRENCY_DECIMALS} decimal places.
                </p>
              </div>
              <div>
                <label htmlFor="market-order-amount" className="mb-1 block text-xs text-gray-500 dark:text-gray-400">
                  Amount ({asset.symbol})
                </label>
                <input
                  id="market-order-amount"
                  type="number"
                  step="any"
                  placeholder="Amount"
                  value={amount}
                  onChange={e => setAmount(e.target.value)}
                  aria-describedby="market-order-amount-precision"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100 placeholder-gray-400 focus:ring-2 focus:ring-blue-500 focus:border-transparent outline-none"
                />
                <p id="market-order-amount-precision" className="mt-1 text-xs text-gray-400">
                  Token precision: {asset.decimals} decimal {asset.decimals === 1 ? 'place' : 'places'}.
                </p>
              </div>
            </div>

            {feePreview && (
              <div className="bg-blue-50 dark:bg-blue-950 border border-blue-200 dark:border-blue-800 rounded-lg p-3 mb-3 text-sm">
                <div className="font-medium text-blue-800 dark:text-blue-300 mb-1">Fee Preview</div>
                <div className="grid grid-cols-3 gap-2 text-xs text-gray-600 dark:text-gray-400">
                  <div>
                    <span className="block text-gray-400">Base Fee</span>
                    <span className="font-medium">{feePreview.baseFee} {feePreview.feeCurrency}</span>
                  </div>
                  <div>
                    <span className="block text-gray-400">Trading Fee</span>
                    <span className="font-medium">{feePreview.tradingFee} {feePreview.feeCurrency}</span>
                  </div>
                  <div>
                    <span className="block text-gray-400">Total</span>
                    <span className="font-medium text-blue-700 dark:text-blue-300">{feePreview.totalFee} {feePreview.feeCurrency}</span>
                  </div>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={isPlacingOrder}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed text-white py-3 rounded-lg font-bold text-sm transition-colors"
            >
              {isPlacingOrder ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="inline-block animate-spin">⟳</span>
                  Placing...
                </span>
              ) : (
                `Place ${side.toUpperCase()} Limit Order`
              )}
            </button>
          </form>
        </section>

        <section className="border border-gray-200 dark:border-gray-700 rounded-lg p-4" aria-label="Recent trades">
          <h2 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-3">Recent Trades</h2>
          {trades.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs" aria-label="Recent trades">
                <thead>
                  <tr className="text-left text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                    <th scope="col" className="pb-1 font-medium">Time</th>
                    <th scope="col" className="pb-1 font-medium">Price</th>
                    <th scope="col" className="pb-1 font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((trade, i) => (
                    <tr key={i} className={`border-b border-gray-100 dark:border-gray-800 ${
                      trade.buyer.toString() === userAddress ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'
                    }`}>
                      <td className="py-1.5">{trade.executedAt.toLocaleTimeString()}</td>
                      <td className="py-1.5 font-medium">{trade.price}</td>
                      <td className="py-1.5">{trade.amount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-gray-400 text-center py-8">No recent trades</p>
          )}
        </section>

        <section className="lg:col-span-3 border border-gray-200 dark:border-gray-700 rounded-lg p-4" aria-label="Open orders">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase">Open Orders</h2>
            <span className="text-xs text-gray-500 dark:text-gray-400">{userOrders.length} active</span>
          </div>
          {userOrders.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                    <th className="pb-2 font-medium">Order</th>
                    <th className="pb-2 font-medium">Side</th>
                    <th className="pb-2 font-medium">Price</th>
                    <th className="pb-2 font-medium">Remaining / Total</th>
                    <th className="pb-2 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {userOrders.map((order) => {
                    const fillStatus = getOrderFillStatus(order);
                    const isBuy = order.orderType === OrderType.BUY;
                    return (
                      <tr key={order.orderId} className="border-b border-gray-100 dark:border-gray-800 last:border-b-0">
                        <td className="py-2 font-medium text-gray-700 dark:text-gray-300">#{order.orderId}</td>
                        <td className={`py-2 font-semibold uppercase ${isBuy ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                          {order.orderType}
                        </td>
                        <td className="py-2">{order.price}</td>
                        <td className="py-2" aria-label={`Remaining quantity: ${fillStatus.remaining} of ${fillStatus.total}`}>
                          <span className="font-medium">{fillStatus.remaining}</span>
                          <span className="text-gray-400"> / {fillStatus.total}</span>
                          {fillStatus.isPartiallyFilled && (
                            <div className="w-24 h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full mt-1 overflow-hidden">
                              <div
                                className="h-full bg-amber-500 rounded-full"
                                style={{ width: `${fillStatus.filledPercent}%` }}
                              />
                            </div>
                          )}
                        </td>
                        <td className="py-2">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                              fillStatus.isPartiallyFilled
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                : 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300'
                            }`}
                            aria-label={`Order status: ${fillStatus.statusLabel}${fillStatus.isPartiallyFilled ? ` (${fillStatus.filledPercent}% filled)` : ''}`}
                          >
                            {fillStatus.statusLabel}
                            {fillStatus.isPartiallyFilled && ` (${fillStatus.filledPercent}%)`}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-gray-400 text-center py-6">No open orders</p>
          )}
        </section>

        <section className="lg:col-span-3 border border-gray-200 dark:border-gray-700 rounded-lg p-4" aria-label="Your portfolio">
          <h2 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-3">Your Portfolio</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="text-center">
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Holdings</label>
              <span className="text-base font-semibold" aria-label={`Holdings: ${vwap} ${asset.symbol}`}>
                {vwap} {asset.symbol}
              </span>
            </div>
            <div className="text-center">
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Unrealized P&L</label>
              <span className={`text-base font-bold ${
                portfolioPnl && !portfolioPnl.startsWith('-') ? 'text-green-600' : 'text-red-500'
              }`} aria-label={`Unrealized profit and loss: ${portfolioPnl || 'N/A'}`}>
                {portfolioPnl || 'N/A'}
              </span>
            </div>
            <div className="text-center">
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Active Orders</label>
              <span className="text-base font-semibold">{activeUserOrders.length}</span>
            </div>
            <div className="text-center">
              <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">Last Trade</label>
              <span className="text-base font-semibold">
                {trades.length > 0 ? trades[trades.length - 1].price : '—'}
              </span>
            </div>
          </div>
          <div className="mt-5 border-t border-gray-200 dark:border-gray-700 pt-4">
            <h3 className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-3">Your Active Orders</h3>
            {ordersFetchError ? (
              <p className="text-sm text-red-600 dark:text-red-400" role="alert">
                Unable to load your active orders: {ordersFetchError}
              </p>
            ) : activeUserOrders.length > 0 ? (
              <ul className="space-y-2">
                {activeUserOrders.map(order => {
                  const isOwner = order.trader.toString() === userAddress;
                  const isPartiallyFilled = Number(order.filledAmount) > 0 && Number(order.remainingAmount) > 0;
                  return (
                    <li
                      key={order.orderId}
                      className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg bg-gray-50 dark:bg-gray-800 p-3 text-sm"
                    >
                      <div>
                        <span className="font-medium">{order.orderType.toUpperCase()} #{order.orderId}</span>
                        <span className="ml-2 text-gray-500 dark:text-gray-400">
                          {order.filledAmount} filled · {order.remainingAmount} remaining @ {order.price}
                        </span>
                        {isPartiallyFilled && (
                          <span className="ml-2 text-amber-700 dark:text-amber-400">Partially filled</span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCancelOrder(order)}
                        disabled={!isOwner || cancellingOrderIds.has(order.orderId)}
                        aria-label={`Cancel ${isPartiallyFilled ? 'remaining quantity of ' : ''}order ${order.orderId}`}
                        className="rounded border border-red-300 px-3 py-1 text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-red-700 dark:text-red-300 dark:hover:bg-red-950"
                      >
                        {cancellingOrderIds.has(order.orderId) ? 'Cancelling…' : 'Cancel order'}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-gray-400">No active orders</p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

export default SecondaryMarket;
