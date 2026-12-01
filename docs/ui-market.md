# UI Market — Order Estimate (Fees & Net Proceeds)

> Drips Wave 11, issue
> [#438](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/438)
> — `feat(ui-market): Show estimated fees and net proceeds before order
> submission`. Implementation: `ui/src/components/SecondaryMarket.tsx` and
> `ui/src/components/orderFees.ts` (the single source of truth for the
> rules below, kept next to the code so docs and implementation cannot drift
> apart).

## What the estimate is

Before a trader submits a limit order, the order form shows an **Order
Estimate** panel directly above the submit button:

| Figure | Meaning |
| --- | --- |
| **Gross Value** | `amount × price`, in the market quote currency (`USDC`), rounded **down** to 6 decimal places. |
| **Base Fee** | The network base fee reported by `MarketClient.estimateTradingFee`, in its own `feeCurrency` (XLM on Stellar). |
| **Trading Fee** | The market's fee for the trade, in the same `feeCurrency`. |
| **Net Proceeds** (sell) | `Gross Value − trading fee` when the fee is charged in the quote currency. |
| **Total Cost** (buy) | `Gross Value + trading fee` when the fee is charged in the quote currency. |
| **Note** | Plain-language explanation of how the figures were derived and which currency the fees are paid in. |

The estimate is indicative only: the Stellar network remains the authority
for the final fee and fill amount, which is stated in the panel itself.

## Input semantics

`buildOrderCostPreview({ side, price, amount, fee })` is a pure function:

| Input | Required | Rule |
| --- | --- | --- |
| `side` | Yes | `'buy'` or `'sell'`. Anything else ⇒ no preview. |
| `price` | Yes | Decimal string that parses to a finite number `> 0`. The same rule the form applies on submit (`isPositiveFiniteNumber`). |
| `amount` | Yes | Same rule as `price`. |
| `fee` | No | `MarketClient.estimateTradingFee` result (`baseFee`, `tradingFee`, `totalFee`, `feeCurrency`). |

A price or amount that is empty, `0`, negative, `NaN`, `Infinity` or
non-numeric returns `null`, so the panel is hidden instead of showing a
misleading figure. Whitespace is trimmed and exponent notation (`1e2`) is
accepted, matching the form's submit validation.

## Fee currency rules

The SDK reports one `feeCurrency` for the whole estimate. Only the
**trading fee** is a cost of the trade; the network base fee is paid from
the trader's balance in `feeCurrency`.

- `feeCurrency` equals the quote currency (`USDC`, case-insensitive): the
  trading fee is added to a buy's **Total Cost** and deducted from a sell's
  **Net Proceeds**.
- `feeCurrency` is a different currency (for example `XLM`): the fee is
  **not** deducted from the quote amount. A sell's **Net Proceeds** equals
  the gross value and the note states that the trading fee is charged
  separately in that currency.

## Failure and boundary semantics

- **Missing or malformed fee estimate** (absent, negative, non-numeric,
  infinite, or missing `feeCurrency`): the panel still shows the gross
  value, marks the fee fields `Unavailable`, and does **not** invent a net
  proceeds / total cost figure.
- **Trading fee above the gross value** on a sell: **Net Proceeds** is shown
  as unavailable with an explanation instead of a negative amount.
- **Trading fee equal to the gross value**: net proceeds are `0.000000`.
- **Rounding** is always in the trader's disfavour: gross value and net
  proceeds round **down**, a buy's total cost rounds **up**, so the estimate
  never overstates a payout or understates a cost.
- The estimate never mutates its inputs, never throws, and never blocks
  order submission on its own — the form's own validation and the on-chain
  result stay authoritative.

## Accessibility

The panel is a polite live region (`role="status"`, `aria-live="polite"`)
so screen-reader users hear the updated estimate as they type, and each
figure carries an explicit `aria-label` including its currency.

## Verification

```bash
cd ui && npm run type-check
npm test -- --runInBand ui/src/components/__tests__/orderFees.test.ts
```

The regression tests in `ui/src/components/__tests__/orderFees.test.ts`
cover both order sides, quote-currency and foreign-currency fees, missing
and malformed fee estimates, invalid and boundary inputs (zero, negative,
`NaN`, `Infinity`), rounding direction, fee-exceeds-value, and input
immutability.
