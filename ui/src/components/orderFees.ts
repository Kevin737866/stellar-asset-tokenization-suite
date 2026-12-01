/**
 * Order cost estimation for the secondary-market order form.
 *
 * Drips Wave 11 — issue
 * [#438](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/438):
 * `feat(ui-market): Show estimated fees and net proceeds before order
 * submission`.
 *
 * The order form (`SecondaryMarket.tsx`) must tell the trader what an order
 * will cost (buy) or pay out (sell) *before* they submit it. This module is
 * the single source of truth for that calculation and is intentionally
 * framework-free (no React, no SDK imports) so the rules can be unit-tested
 * with the plain Node Jest setup.
 *
 * ## Input semantics
 *
 * - `side` is `'buy'` or `'sell'`; any other value makes the preview
 *   unavailable (`buildOrderCostPreview` returns `null`).
 * - `price` and `amount` are decimal strings (exactly what the form inputs
 *   hold). They are valid only when they parse to a finite number greater
 *   than zero — the same rule the form applies on submit
 *   (`isPositiveFiniteNumber`). Empty strings, `0`, negative values,
 *   `NaN`, `Infinity` and non-numeric text produce `null` (no preview is
 *   shown rather than a misleading one).
 * - `fee` is the SDK's `estimateTradingFee` result. It is optional: when it
 *   is missing, malformed, negative or missing its currency, the preview
 *   still shows the gross order value but marks the fees as unavailable and
 *   does **not** invent a net-proceeds / total-cost figure.
 *
 * ## Fee currency and net proceeds
 *
 * The SDK reports one `feeCurrency` for the whole fee estimate (XLM on
 * Stellar today) plus `baseFee`, `tradingFee` and `totalFee`. Only the
 * trading fee is a cost of the trade itself; the network base fee is paid
 * from the trader's balance in `feeCurrency`.
 *
 * - When `feeCurrency` is the quote currency, the trading fee reduces a sell
 *   order's proceeds and is added to a buy order's cost.
 * - When it is a different currency, the fee is not deducted from the quote
 *   amount: a sell's `netProceeds` equals the gross value and `note` explains
 *   that the trading fee is charged separately in `feeCurrency`.
 *
 * Rounding is always in the trader's disfavour so an estimate never
 * overstates what a sell pays out: gross and net proceeds round **down** to
 * the quote currency's precision, and a buy's total cost rounds **up**.
 *
 * ## Failure semantics
 *
 * Pure function, no side effects and no mutation of its inputs. A failed or
 * missing estimate never blocks order submission by itself — the form keeps
 * its own validation and the network remains the authority — it only renders
 * "fee estimate unavailable".
 */
import BigNumber from 'bignumber.js';

/** Quote currency of the secondary market (prices are denominated in it). */
export const QUOTE_CURRENCY = 'USDC';

/** Quote-currency precision: amounts are rounded to this many decimal places. */
export const QUOTE_CURRENCY_DECIMALS = 6;

export type OrderSide = 'buy' | 'sell';

/** Structural mirror of `MarketClient.estimateTradingFee` in `sdk/src/marketClient.ts`. */
export interface TradingFeeEstimate {
  baseFee: string;
  tradingFee: string;
  totalFee: string;
  feeCurrency: string;
}

export interface OrderCostPreviewInput {
  side: OrderSide;
  /** Limit price in `QUOTE_CURRENCY`, as typed in the form. */
  price: string;
  /** Order size in the token being traded, as typed in the form. */
  amount: string;
  /** Fee estimate from the SDK; `null` / omitted while it is loading or unavailable. */
  fee?: TradingFeeEstimate | null;
}

export interface OrderCostPreview {
  side: OrderSide;
  /** `amount × price`, in the quote currency, rounded down to 6 dp. */
  grossValue: string;
  quoteCurrency: string;
  /** `false` when the fee estimate is missing or malformed. */
  feeAvailable: boolean;
  baseFee: string | null;
  tradingFee: string | null;
  totalFee: string | null;
  feeCurrency: string | null;
  /** `true` when the trading fee is charged in the quote currency. */
  feeInQuoteCurrency: boolean;
  /** Sell only: `grossValue − trading fee`. `null` when it cannot be estimated. */
  netProceeds: string | null;
  /** Buy only: `grossValue + trading fee`. `null` when it cannot be estimated. */
  totalCost: string | null;
  /** Human-readable explanation of how the figures were derived. */
  note: string;
}

/**
 * Parse a decimal string that must be a finite number greater than zero.
 * Mirrors the order form's submit-time validation so the preview never
 * disagrees with what the form will accept.
 */
function parsePositive(value: unknown): BigNumber | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;

  const asNumber = Number(trimmed);
  if (!Number.isFinite(asNumber) || asNumber <= 0) return null;

  const parsed = new BigNumber(trimmed);
  return parsed.isFinite() && parsed.gt(0) ? parsed : null;
}

/** Parse a decimal string that must be a finite number >= 0 (fees may be zero). */
function parseNonNegative(value: unknown): BigNumber | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;

  const asNumber = Number(trimmed);
  if (!Number.isFinite(asNumber) || asNumber < 0) return null;

  const parsed = new BigNumber(trimmed);
  return parsed.isFinite() && parsed.gte(0) ? parsed : null;
}

function toQuoteAmount(value: BigNumber): string {
  return value.decimalPlaces(QUOTE_CURRENCY_DECIMALS, BigNumber.ROUND_DOWN).toFixed(QUOTE_CURRENCY_DECIMALS);
}

/**
 * Build the cost preview shown above the order-submit button.
 *
 * Returns `null` when the inputs cannot produce an honest estimate (missing
 * input, unknown side, non-positive price/amount). Never throws and never
 * mutates `input` or its `fee` object.
 */
export function buildOrderCostPreview(
  input: OrderCostPreviewInput | null | undefined
): OrderCostPreview | null {
  if (!input || typeof input !== 'object') return null;

  const { side, price, amount } = input;
  if (side !== 'buy' && side !== 'sell') return null;

  const priceValue = parsePositive(price);
  const amountValue = parsePositive(amount);
  if (!priceValue || !amountValue) return null;

  const gross = amountValue.times(priceValue);
  const grossValue = toQuoteAmount(gross);

  const fee = input.fee;
  const baseFee = fee ? parseNonNegative(fee.baseFee) : null;
  const tradingFee = fee ? parseNonNegative(fee.tradingFee) : null;
  const totalFee = fee ? parseNonNegative(fee.totalFee) : null;
  const feeCurrency =
    fee && typeof fee.feeCurrency === 'string' && fee.feeCurrency.trim() !== ''
      ? fee.feeCurrency.trim()
      : null;
  const feeAvailable = Boolean(baseFee && tradingFee && totalFee && feeCurrency);

  const sideLabel = side === 'sell' ? 'Net proceeds' : 'Total cost';

  if (!feeAvailable) {
    return {
      side,
      grossValue,
      quoteCurrency: QUOTE_CURRENCY,
      feeAvailable: false,
      baseFee: null,
      tradingFee: null,
      totalFee: null,
      feeCurrency: null,
      feeInQuoteCurrency: false,
      netProceeds: null,
      totalCost: null,
      note: `Fee estimate unavailable. ${sideLabel} will be confirmed by the network on submission.`,
    };
  }

  const availableTradingFee = tradingFee as BigNumber;
  const feeInQuoteCurrency = (feeCurrency as string).toUpperCase() === QUOTE_CURRENCY;
  const tradingFeeInQuote = feeInQuoteCurrency ? availableTradingFee : new BigNumber(0);

  if (side === 'sell') {
    const net = gross.minus(tradingFeeInQuote);

    if (net.lt(0)) {
      return {
        side,
        grossValue,
        quoteCurrency: QUOTE_CURRENCY,
        feeAvailable: true,
        baseFee: (baseFee as BigNumber).toString(),
        tradingFee: availableTradingFee.toString(),
        totalFee: (totalFee as BigNumber).toString(),
        feeCurrency,
        feeInQuoteCurrency,
        netProceeds: null,
        totalCost: null,
        note: 'Estimated trading fee exceeds the gross order value, so net proceeds cannot be estimated.',
      };
    }

    return {
      side,
      grossValue,
      quoteCurrency: QUOTE_CURRENCY,
      feeAvailable: true,
      baseFee: (baseFee as BigNumber).toString(),
      tradingFee: availableTradingFee.toString(),
      totalFee: (totalFee as BigNumber).toString(),
      feeCurrency,
      feeInQuoteCurrency,
      netProceeds: toQuoteAmount(net),
      totalCost: null,
      note: feeInQuoteCurrency
        ? `After the ${availableTradingFee.toString()} ${QUOTE_CURRENCY} trading fee. The network base fee is paid separately in ${feeCurrency}.`
        : `The trading fee is charged in ${feeCurrency}, so it is not deducted from your ${QUOTE_CURRENCY} proceeds.`,
    };
  }

  const total = gross.plus(tradingFeeInQuote).decimalPlaces(QUOTE_CURRENCY_DECIMALS, BigNumber.ROUND_UP);

  return {
    side,
    grossValue,
    quoteCurrency: QUOTE_CURRENCY,
    feeAvailable: true,
    baseFee: (baseFee as BigNumber).toString(),
    tradingFee: availableTradingFee.toString(),
    totalFee: (totalFee as BigNumber).toString(),
    feeCurrency,
    feeInQuoteCurrency,
    netProceeds: null,
    totalCost: total.toFixed(QUOTE_CURRENCY_DECIMALS),
    note: feeInQuoteCurrency
      ? `Includes the ${availableTradingFee.toString()} ${QUOTE_CURRENCY} trading fee. The network base fee is paid separately in ${feeCurrency}.`
      : `The trading fee is charged in ${feeCurrency} and is not included in the ${QUOTE_CURRENCY} total.`,
  };
}
