# poloniex-api-node Changelog

**poloniex-api-node** module adheres to [Semantic Versioning](http://semver.org/).

## Unreleased

**Spot WebSocket** — Added [Ed25519 authentication](README.md#ed25519-authentication) for private connections through `ed25519PrivateKey`. WebSocket connections use HMAC when `apiSecret` is supplied.

## v4.0.0

**Breaking change** — Requires Node.js 22.13.0 or later.

**Breaking change** — Official CommonJS support has been removed. The package now ships native ESM only. Use `import Poloniex from 'poloniex-api-node'`.

**Breaking change** — Removed REST rate-limit management, including `apiCallRates`, `apiCallRateLimits` and rate queries. Applications must manage their own request frequency. [Remove calls used only to query rates](README.md#rate-limits). Removing just `getApiCallRateInfo` would execute the request. A truthy value now causes a local rejection before signing or sending.

**Breaking change** — Required path parameters are now validated before signing or dispatching requests. Missing, `null`, empty-string, or whitespace-only values reject with `Missing required parameter: <name>`. This applies to `symbol` in `getMarkPriceComponents`, `getOrderBook`, `getCandles`, and `getTrades`, and to `id` in `replaceOrder`, `getOrderDetails`, `cancelOrder`, `replaceSmartOrder`, `getSmartOrderDetails`, `cancelSmartOrder`, and `getOrderTrades`.

**WebSocket changes** — Connection options are now forwarded to `forever-websocket`; the wrapper still selects the Poloniex endpoint and ignores `createWebSocket`, `createConnection`, and `followRedirects`. The default `{"event":"ping"}` heartbeat now runs every 20 seconds instead of 30, and `ping: null` disables it. Debug logging now records connection lifecycle events only and no longer wraps `send()` or logs message payloads.

**Fix** — `getSmartOrderDetails` now signs and sends `GET /smartorders/{id}` instead of `GET /orders/{id}`.

**Fix** — `createBatchOrders({ orders })` now signs and sends `orders` as a top-level JSON array.

**Fix** — Authenticated GET requests now transmit the same sorted, URI-encoded query string that is signed (axios previously encoded spaces as `+` and left `,` unescaped). DELETE/POST/PUT requests without parameters omit the body when the endpoint allows it. `cancelAllOrders()` and `cancelAllSmartOrders()` sign and send `{}` when called without filters.

**Security** — Public and authenticated REST requests now reject HTTP redirects, keeping signed requests on their original endpoint.

**REST errors** — Request failures now expose HTTP status, status text, the raw `Retry-After` header, and the request method and path on standard `Error` objects. Poloniex error codes take precedence over request and network codes and retain their original type. See [REST error handling](README.md#rest-error-handling).

**Spot REST** — Added `getAccountsInterestHistory()` for margin interest records and `withdrawCurrencyV2()` for on-chain withdrawals and transfers to Poloniex or HTX accounts. See [Authenticated API Methods](README.md#authenticated-api-methods).

**Spot REST** — Added `getCurrenciesV2()` for per-network currency metadata, with an optional currency symbol for a single-currency lookup. See [Public API Methods](README.md#public-api-methods).

**Spot REST** — Added optional [constructor settings](README.md#constructor) for the maximum age of signed requests (`recvWindow`) and the HTTP transport timeout for all REST requests (`restTimeout`).

**Spot REST** — Added [Ed25519 signing](README.md#ed25519-authentication) for private REST requests through the `ed25519PrivateKey` constructor option. HMAC-SHA256 is the default.

**Breaking change** — `newAuthenticatedWebSocket()` throws synchronously before creating the socket if `apiKey` or `apiSecret` is missing, regardless of the REST signing method.

**Development** — The repository now uses npm with `package-lock.json` instead of Yarn PnP. Install dependencies with `npm ci` and run the JavaScript in `src/` directly; there is no build step.

## Earlier releases

Changes for v3 are maintained under [GitHub releases](https://github.com/dutu/poloniex-api-node/releases).

For changes prior version 3.0.0 check the [CHANGELOG for legacy API](https://github.com/dutu/poloniex-api-node/blob/legacy_API/CHANGELOG.md). 
