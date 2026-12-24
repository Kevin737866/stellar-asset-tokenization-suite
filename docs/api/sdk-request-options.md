# SDK: Read-only request options

Read-only SDK requests accept an optional `RequestOptions` object:

```ts
interface RequestOptions {
  timeoutMs?: number;   // maximum wait, in milliseconds
  signal?: AbortSignal; // caller-owned cancellation signal
}
```

- `timeoutMs` overrides the client default. If omitted, the client uses
  `RWASDKConfig.requestTimeoutMs`. If that is also omitted,
  `DEFAULT_REQUEST_TIMEOUT_MS` (30 000 ms) applies.
- `signal` aborts the request. The promise rejects with
  `RequestAbortedError`.
- A request that exceeds its timeout rejects with `TimeoutError`.
- Invalid timeout values (zero, negative, `NaN`, or infinite) reject with
  `InvalidParametersError` before the request is sent.

## Configure a shared default

All clients read the same `requestTimeoutMs` value from the SDK config:

```ts
const sdk = createStellarRWASDK('testnet', contracts, {
  requestTimeoutMs: 10_000,
});
```

## Use per-request options

```ts
const controller = new AbortController();

const token = sdk
  .createTokenClient(tokenAddress)
  .getTokenInfo({ signal: controller.signal, timeoutMs: 5_000 });

// Cancel the request if it is no longer needed.
controller.abort();
```

The helpers are exported for advanced use:

- `withRequestOptions(request, options, defaultTimeoutMs)`
- `resolveRequestTimeout(defaultTimeoutMs, options)`
- `validateRequestTimeout(timeoutMs)`
- `RequestAbortedError`
- `DEFAULT_REQUEST_TIMEOUT_MS`

## Methods that accept `RequestOptions`

- `TokenClient`: `getTokenInfo`, `getBalance`, `getTokenStats`,
  `getTransferHistory`, `checkTransferAllowed`
- `ComplianceClient`: `getKYCStatus`, `getComplianceRules`
- `DividendClient`: `getDistribution`, `getActiveDistributions`, `getClaimInfo`
- `MarketClient`: `getOrderBook`, `getOrder`, `getUserOrders`, `getRecentTrades`
- `AssetFactory`: `getAllAssets`

Write operations keep their existing `TransactionOptions.timeout` (in
seconds), because they control the transaction validity window rather than the
HTTP request.
