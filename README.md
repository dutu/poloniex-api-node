# poloniex-api-node

[![Tests](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml/badge.svg)](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml)

**poloniex-api-node** is a Node.js wrapper for the Poloniex Spot and Futures V3 REST and WebSocket APIs. Both clients support HMAC-SHA256 and Ed25519 authentication.

## Contents

* [Installation](#installation)
* [Quick start](#quick-start)
* [Configuration](#configuration)
* [REST API](#rest-api)
* [WebSocket API](#websocket-api)
* [REST API methods](#rest-api-methods)
* [Futures V3](#futures-v3)
* [Migrating from v3](#migrating-from-v3)
* [Release notes](#release-notes)
* [Development](#development)
* [Contributors](#contributors)
* [License](#license)

## Installation

Requires Node.js 22.13.0 or later.

```sh
npm install poloniex-api-node
```

Version 4 is an ES module (ESM). Use a `.mjs` file or set `"type": "module"` in your project's `package.json`.

## Quick start

Use the named imports `PoloniexSpot` for Spot and `PoloniexFutures` for Futures V3. The default import still references the exact same class as `PoloniexSpot`, so existing Spot code can keep its imports and constructor calls. See [Futures V3](#futures-v3) for the Futures client.

### Public REST requests

No API credentials are required.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const poloniex = new PoloniexSpot()
const price = await poloniex.getPrices({ symbol: 'BTC_USDT' })

console.log(price)
```

### Authenticated REST requests

Supply your Poloniex API key and secret for HMAC-SHA256 authentication. Set the `apiKey` and `apiSecret` environment variables before running the example.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const poloniex = new PoloniexSpot({
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
})

const balances = await poloniex.getAccountsBalances()

console.log(balances)
```

Use only the API permissions your application needs. A read-only API key is sufficient for this example. Never commit or log API credentials.

See [WebSocket API](#websocket-api) for public and authenticated streaming connections.

## Configuration

These settings describe the Spot client. See [Futures configuration](#futures-configuration) for Futures V3.

### Constructor

`new PoloniexSpot({ apiKey, apiSecret, ed25519PrivateKey, recvWindow, restTimeout })`

All constructor options are optional.

| Option | Description | Default |
| --- | --- | --- |
| `apiKey` | Poloniex API key identifier | None |
| `apiSecret` | HMAC-SHA256 signing secret | None |
| `ed25519PrivateKey` | Ed25519 private signing key (PEM string, buffer or private `KeyObject`) | None |
| `recvWindow` | Maximum age of a signed REST request, in milliseconds | Header omitted |
| `restTimeout` | HTTP transport timeout for REST requests, in milliseconds | Axios default (normally no timeout) |

`recvWindow` applies only to authenticated REST requests and is validated by Poloniex. `restTimeout` applies to all REST requests and controls how long Axios waits before timing out. Neither option controls WebSocket timeouts.

See [Poloniex REST authentication](https://api-docs.poloniex.com/spot/api/#authentication) and [Axios request configuration](https://github.com/axios/axios#request-config).

### Authentication

| Access | Credentials |
| --- | --- |
| Public | None |
| HMAC-SHA256 | `apiKey` and `apiSecret` |
| Ed25519 | `apiKey` and `ed25519PrivateKey` |

Both signing methods are supported for authenticated REST and WebSocket requests. Configure one signing method per instance. If both signing credentials are supplied, REST uses Ed25519 and WebSocket uses HMAC-SHA256.

### Ed25519 authentication

Register an Ed25519 public key with Poloniex and supply its matching private key to the constructor. The private key is validated when the client is constructed; it is never sent to Poloniex.

See [ED25519.md](ED25519.md) for key generation, registration and environment variable setup.

```js
import { readFileSync } from 'node:fs'
import { PoloniexSpot } from 'poloniex-api-node'

const poloniex = new PoloniexSpot({
  apiKey: process.env.POLONIEX_ED25519_API_KEY,
  ed25519PrivateKey: readFileSync(process.env.POLONIEX_ED25519_KEY_FILE)
})

const accounts = await poloniex.getAccountsInfo()

console.log(accounts)
```

The same client can create an authenticated WebSocket with `newAuthenticatedWebSocket()`.

## REST API

### Request parameters

All REST methods return a Promise that resolves to the response data.

Pass the request parameters in a single object using the parameter names from the [Poloniex API documentation](https://api-docs.poloniex.com/spot/). Methods that do not require parameters can be called without arguments.

See the [REST API methods](#rest-api-methods) for the complete list of supported endpoints.

### Rate limits

The library does not implement rate limiting, request throttling or automatic retries. Applications must manage their request frequency according to the [Poloniex API rate limits](https://api-docs.poloniex.com/spot/api/#rate-limits) applicable to their account and IP address.

If upgrading from version 3, see [Migrating from v3](#migrating-from-v3) before removing any calls that query request rates.

### REST error handling

Failed requests reject with a standard JavaScript `Error`. The following properties are available when applicable; otherwise they are `undefined`.

| Property | Type | Description |
| --- | --- | --- |
| `message` | string | HTTP status and available exchange detail, or a transport error message |
| `code` | number or string | Poloniex error code, or the underlying request or network error code |
| `status` | number | HTTP response status |
| `statusText` | string | HTTP response status text |
| `retryAfter` | string | Raw `Retry-After` header (seconds or an HTTP date) |
| `method` | string | HTTP request method |
| `path` | string | API endpoint path, including any path parameter |

The original type of `code` is preserved. Use `status` to check HTTP status independently. Transport errors without an HTTP response have no HTTP status or retry metadata. Local validation errors have their usual error message.

```js
try {
  const balances = await poloniex.getAccountsBalances()
  console.log(balances)
} catch (error) {
  if (error.status === 429) {
    console.error('Rate limited', error.retryAfter)
  } else {
    console.error(error.message)
  }
}
```

See the [Poloniex error codes](https://api-docs.poloniex.com/spot/error-code) for exchange-specific errors.

- Successful batch requests return the exchange response, which may contain both individual successes and failures.
- HTTP redirects are not followed.
- Error details are filtered on a best-effort basis to reduce credential exposure. Never assume error messages are safe to log or share; HTTP 401 and 403 errors omit the response body message.
- After a timeout or connection failure, a state-changing request may already have been processed. Verify the outcome before retrying an order, cancellation, transfer or withdrawal.

## WebSocket API

Create a WebSocket from a `PoloniexSpot` instance with:

* `newPublicWebSocket(options)` — public market data.
* `newAuthenticatedWebSocket(options)` — private account data and trading requests.

Each method returns a separate [ForeverWebSocket](https://github.com/dutu/forever-websocket) instance. Connections open automatically by default; set `automaticOpen: false` to attach handlers before connecting.

Use `ws.send()` to send Poloniex commands. JavaScript objects are automatically serialized to JSON.

### Public channels

No credentials are required. Subscribe on every `open` event so subscriptions are restored after reconnecting.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const poloniex = new PoloniexSpot()
const ws = poloniex.newPublicWebSocket({ automaticOpen: false })

ws.on('error', () => console.error('WebSocket error'))

ws.on('open', () => {
  ws.send({ event: 'subscribe', channel: ['symbols'], symbols: ['BTC_USDT'] })
})

ws.on('message', (data) => {
  const message = JSON.parse(data)
  console.log(message)
})

process.once('SIGINT', () => ws.close())

await ws.connect()
```

See the [public WebSocket channels](https://api-docs.poloniex.com/spot/websocket/reference-data) and [market data channels](https://api-docs.poloniex.com/spot/websocket/market-data).

### Authenticated channels

The client must have `apiKey` and either `apiSecret` or `ed25519PrivateKey`. Missing credentials cause `newAuthenticatedWebSocket()` to throw synchronously, before creating the socket.

Authentication is sent automatically on every connection, including after reconnecting. Wait for a successful `auth` response before subscribing or sending trading requests.

The following example uses HMAC-SHA256. An [Ed25519-configured client](#ed25519-authentication) uses the same WebSocket method and event handling.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const poloniex = new PoloniexSpot({
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
})

const ws = poloniex.newAuthenticatedWebSocket({ automaticOpen: false })

ws.on('error', () => console.error('WebSocket error'))

ws.on('message', (data) => {
  const message = JSON.parse(data)

  if (message.channel === 'auth') {
    if (message.data?.success === true) {
      ws.send({ event: 'subscribe', channel: ['balances'] })
    } else {
      console.error('Authentication failed')
      ws.close()
    }

    return
  }

  if (message.channel === 'balances' && message.data) {
    console.log(message.data)
  }
})

process.once('SIGINT', () => ws.close())

await ws.connect()
```

The examples print received data locally. Avoid logging sensitive account data in production. See [Poloniex WebSocket authentication](https://api-docs.poloniex.com/spot/websocket/authentication).

### Connection options and lifecycle

Both factory methods accept optional configuration for `forever-websocket`.

| Option | Description | Default |
| --- | --- | --- |
| `automaticOpen` | Open the connection immediately | `true` |
| `reconnect` | Reconnection configuration; `null` disables reconnecting | Enabled |
| `ping` | Heartbeat configuration; `null` disables heartbeats | Poloniex JSON ping every 20 seconds |
| `connectTimeout` | Timeout for establishing a connection, in ms | No timeout |
| `timeout` | Inactivity timeout, in ms | No timeout |

Use `await ws.connect()` to initiate a connection when automatic opening is disabled. Call `ws.close()` when the connection is no longer needed; it closes without attempting to reconnect.

The wrapper selects the Poloniex endpoint and ignores `createWebSocket`, `createConnection` and `followRedirects`. See the [forever-websocket documentation](https://github.com/dutu/forever-websocket#constructor) for the full list of options and lifecycle events.

### Subscription management

Use these commands on an open connection. Private subscriptions require successful authentication first.

```js
ws.send({ event: 'subscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe_all' })
ws.send({ event: 'list_subscriptions' })
```

Subscriptions must be restored by your application after reconnecting. See [Poloniex subscription commands](https://api-docs.poloniex.com/spot/websocket/#subscriptions).

### Trading requests

After private WebSocket authentication, send a command with an `event` (`createOrder`, `cancelOrders` or `cancelAllOrders`) and a `params` object containing the operation's parameters. Use the optional string `id` to match replies to requests in the `message` handler.

For example, the following sends an actual order request if the socket is authenticated and the API key has trading permission:

```js
ws.send({
  event: 'createOrder',
  params: {
    symbol: 'BTC_USDT',
    side: 'BUY',
    type: 'LIMIT',
    price: '40000',
    quantity: '0.001'
  },
  id: 'request-1'
})
```

Do not automatically replay trading requests after reconnecting. The exchange may already have executed a request even if no reply was received.

See [Poloniex WebSocket trading requests](https://api-docs.poloniex.com/spot/websocket/trade-request).

### Order book management

WebSocket messages are delivered unchanged. When using `book_lv2`, your application is responsible for:

1. Initializing or replacing its local book from an exchange snapshot.
2. Applying updates in sequence for each symbol; each update's `lastId` must match the preceding message's `id`.
3. Discarding a stale book after a sequence gap or reconnect, resubscribing, and waiting for a fresh snapshot.

See [Poloniex Book Level 2](https://api-docs.poloniex.com/spot/websocket/market-data#book-level-2).

## REST API methods

Each method links to the corresponding Poloniex endpoint documentation. Calling `cancelAllOrders()` or `cancelAllSmartOrders()` without filters cancels all applicable orders.

### Public API Methods

#### Reference Data
* [`getSymbols`](https://api-docs.poloniex.com/spot/api/public/reference-data#symbol-information) - symbol and trading information
* [`getCurrencies`](https://api-docs.poloniex.com/spot/api/public/reference-data#currency-information) - supported currencies
* [`getCurrenciesV2`](https://api-docs.poloniex.com/spot/api/public/reference-data#currencyv2-information) - currency metadata per network; optional `currency` filter
* [`getTimestamp`](https://api-docs.poloniex.com/spot/api/public/reference-data#system-timestamp) - exchange server time

#### Market Data
* [`getPrices`](https://api-docs.poloniex.com/spot/api/public/market-data#prices) - latest trade prices
* [`getMarkPrice`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price) - mark price for cross-margin symbols
* [`getMarkPriceComponents`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price-components) - mark price components
* [`getOrderBook`](https://api-docs.poloniex.com/spot/api/public/market-data#order-book) - order book for a symbol
* [`getCandles`](https://api-docs.poloniex.com/spot/api/public/market-data#candles) - OHLC candles for a symbol and interval
* [`getTrades`](https://api-docs.poloniex.com/spot/api/public/market-data#trades) - recent trades
* [`getTicker`](https://api-docs.poloniex.com/spot/api/public/market-data#ticker) - 24-hour ticker data

#### Margin
* [`getCollateralInfo`](https://api-docs.poloniex.com/spot/api/public/margin#collateral-info) - currency collateral information
* [`getBorrowRatesInfo`](https://api-docs.poloniex.com/spot/api/public/margin#borrow-rates-info) - borrow rates for currencies and tiers

### Authenticated API Methods
#### Accounts
* [`getAccountsInfo`](https://api-docs.poloniex.com/spot/api/private/account#account-information) - account information
* [`getAccountsBalances`](https://api-docs.poloniex.com/spot/api/private/account#all-account-balances) - account IDs, types and balances
* [`getAccountsActivity`](https://api-docs.poloniex.com/spot/api/private/account#account-activity) - account activity history, including rebates and staking
* [`accountsTransfer`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer) - transfer funds between accounts
* [`getAccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer-records) - account transfer history
* [`getFeeInfo`](https://api-docs.poloniex.com/spot/api/private/account#fee-info) - account fee rates
* [`getAccountsInterestHistory`](https://api-docs.poloniex.com/spot/api/private/account#interest-history) - margin interest history, with pagination and time filters

#### Subaccounts
* [`getSubaccountsInfo`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-information) - accounts within an account group
* [`getSubaccountsBalances`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-balances) - subaccount balances by currency and account type
* [`subaccountsTransfer`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer) - transfer funds within an account group
* [`getSubaccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer-records) - subaccount transfer history

#### Wallets
* [`getDepositAddresses`](https://api-docs.poloniex.com/spot/api/private/wallet#deposit-addresses) - deposit addresses
* [`getWalletsActivityRecords`](https://api-docs.poloniex.com/spot/api/private/wallet#wallets-activity-records) - deposit and withdrawal history
* [`createNewCurrencyAddress`](https://api-docs.poloniex.com/spot/api/private/wallet#new-currency-address) - create a currency deposit address
* [`withdrawCurrency`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency) - submit a withdrawal
* [`withdrawCurrencyV2`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency-v2) - submit an on-chain withdrawal or transfer to a Poloniex or HTX account

#### Margin
* [`getMarginAccountInfo`](https://api-docs.poloniex.com/spot/api/private/margin#account-margin) - margin account information
* [`getMarginBorrowStatus`](https://api-docs.poloniex.com/spot/api/private/margin#borrow-status) - currency borrow status
* [`getMarginMaxSize`](https://api-docs.poloniex.com/spot/api/private/margin#maximum-buysell-amount) - maximum available buy or sell size

#### Orders
* [`createOrder`](https://api-docs.poloniex.com/spot/api/private/order#create-order) - create an order
* [`createBatchOrders`](https://api-docs.poloniex.com/spot/api/private/order#create-multiple-orders) - create multiple orders in one request
* [`replaceOrder`](https://api-docs.poloniex.com/spot/api/private/order#cancel-replace-order) - cancel and replace an active order
* [`getOpenOrders`](https://api-docs.poloniex.com/spot/api/private/order#open-orders) - active orders
* [`getOrderDetails`](https://api-docs.poloniex.com/spot/api/private/order#order-details) - order status
* [`cancelOrder`](https://api-docs.poloniex.com/spot/api/private/order#cancel-order-by-id) - cancel an active order
* [`cancelBatchOrders`](https://api-docs.poloniex.com/spot/api/private/order#cancel-multiple-orders-by-ids) - cancel orders by ID
* [`cancelAllOrders`](https://api-docs.poloniex.com/spot/api/private/order#cancel-all-orders) - cancel all orders, optionally filtered
* [`setKillSwitch`](https://api-docs.poloniex.com/spot/api/private/order#kill-switch) - set the order-cancellation timer for regular and smart orders
* [`getKillSwitchStatus`](https://api-docs.poloniex.com/spot/api/private/order#kill-switch-status) - kill-switch status

#### Smart Orders
* [`createSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#create-order) - create a smart order
* [`replaceSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-replace-order) - cancel and replace an untriggered smart order
* [`getSmartOpenOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#open-orders) - pending smart orders
* [`getSmartOrderDetails`](https://api-docs.poloniex.com/spot/api/private/smart-order#order-details) - smart order status
* [`cancelSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-order-by-id) - cancel a smart order
* [`cancelBatchSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-multiple-orders-by-id) - cancel smart orders by ID
* [`cancelAllSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-all-orders) - cancel all smart orders, optionally filtered

#### Order History
* [`getOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#orders-history) - historical orders
* [`getSmartOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#smart-orders-history) - historical smart orders

#### Trades
* [`getTradesHistory`](https://api-docs.poloniex.com/spot/api/private/trade#trade-history) - account trade history
* [`getOrderTrades`](https://api-docs.poloniex.com/spot/api/private/trade#trades-by-order-id) - trades for a specific order

## Futures V3

### Futures configuration

Use `new PoloniexFutures({ apiKey, apiSecret, ed25519PrivateKey, recvWindow, restTimeout })`. Public requests and public WebSockets work without credentials. Private requests and subscriptions use a Poloniex API key and a signing credential. Use `apiSecret` for HMAC-SHA256 or `ed25519PrivateKey` for Ed25519. A read-only key is sufficient for account queries and private subscriptions. Trading and position changes require the corresponding Futures permissions.

The examples use the same `apiKey` and `apiSecret` environment variables as Spot.

`recvWindow` sets the maximum age of a signed REST request in milliseconds. `restTimeout` sets the Axios timeout for all Futures REST requests in milliseconds. Both are optional. WebSocket timeouts are configured when creating the connection.

```js
import { PoloniexFutures } from 'poloniex-api-node'

const market = new PoloniexFutures({ restTimeout: 5000 })
const book = await market.getOrderBook({ symbol: 'BTC_USDT_PERP', limit: 5 })
console.log(book.data)

const account = new PoloniexFutures({
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
})
const balance = await account.getAccountBalance()
console.log(balance.data)
```

#### Futures Ed25519 authentication

Register the Ed25519 public key with Poloniex. Pass the matching private key
as a PEM string, PEM buffer or private `KeyObject` to sign both Futures REST
and WebSocket requests. `ed25519PrivateKey` takes precedence over `apiSecret`
when both are supplied.

```js
import { readFileSync } from 'node:fs'
import { PoloniexFutures } from 'poloniex-api-node'

const futures = new PoloniexFutures({
  apiKey: process.env.POLONIEX_ED25519_API_KEY,
  ed25519PrivateKey: readFileSync(process.env.POLONIEX_ED25519_KEY_FILE)
})

const balance = await futures.getAccountBalance()
```

See the [read-only integration test instructions](DEVELOPMENT.md#futures-ed25519-authentication).

### Futures REST methods

Pass fields using their Futures API names. Most methods take a parameter object. `createMultipleOrders()` takes an array of order objects. Methods with only optional fields can be called without arguments.

Successful calls return the full exchange response, including its `code`, `msg` and `data` fields. A failed top-level exchange `code` rejects the call even on HTTP 200. The error uses the [REST error properties](#rest-error-handling), so check both `error.code` and `error.status`. A successful batch response can contain individual failures in `data`. [Futures error codes](https://api-docs.poloniex.com/v3/futures/error)

#### Public market data

All paths below start with `GET /v3/market/`. The method tables list required fields. For optional filters and values see the [Futures REST reference](https://api-docs.poloniex.com/v3/futures/api/market/get-order-book).

| Method | Path suffix | Required fields |
| --- | --- | --- |
| `getOrderBook()` | `orderBook` | `symbol` |
| `getCandles()` | `candles` | `symbol`, `interval` |
| `getTrades()` | `trades` | `symbol` |
| `getLiquidationOrders()` | `liquidationOrder` | |
| `getTicker()` | `tickers` | |
| `getIndexPrice()` | `indexPrice` | |
| `getIndexPriceComponents()` | `indexPriceComponents` | `symbol` |
| `getIndexPriceCandles()` | `indexPriceCandlesticks` | `symbol`, `interval` |
| `getPremiumIndexCandles()` | `premiumIndexCandlesticks` | `symbol`, `interval` |
| `getMarkPrice()` | `markPrice` | |
| `getMarkPriceCandles()` | `markPriceCandlesticks` | `symbol`, `interval` |
| `getAllInstruments()` | `allInstruments` | |
| `getInstruments()` | `instruments` | `symbol` |
| `getFundingRate()` | `fundingRate` | `symbol` |
| `getFundingRateHistory()` | `fundingRate/history` | |
| `getOpenInterest()` | `openInterest` | `symbol` |
| `getInsuranceFund()` | `insurance` | |
| `getFuturesRiskLimit()` | `riskLimit` | `symbol` |
| `getLimitPrice()` | `limitPrice` | `symbol` (comma-separated for multiple contracts) |

#### Account, orders and positions

| Method | Endpoint | Required fields |
| --- | --- | --- |
| `getAccountBalance()` | `GET /v3/account/balance` | |
| `getAccountBills()` | `GET /v3/account/bills` | |
| `createOrder()` | `POST /v3/trade/order` | `symbol`, `side`, `type`, `sz`. Supply `px` for limit orders and `mgnMode` and `posSide` as required by the position mode. |
| `createMultipleOrders()` | `POST /v3/trade/orders` | An array of order objects with the same fields as `createOrder()` |
| `cancelOrder()` | `DELETE /v3/trade/order` | `symbol` and either `ordId` or `clOrdId` |
| `cancelMultipleOrders()` | `DELETE /v3/trade/batchOrders` | `symbol` and either `ordIds` or `clOrdIds` as an array of strings |
| `cancelAllOrders()` | `DELETE /v3/trade/allOrders` | No required fields. Optional filters are a non-empty `symbol` and `side` (`BUY`, `SELL` or empty for both sides). Omit both filters to cancel all pending orders. |
| `closePosition()` | `POST /v3/trade/position` | `symbol` (empty string closes all matching positions), `mgnMode` and, in hedge mode, `posSide` |
| `closeAllPositions()` | `POST /v3/trade/positionAll` | |
| `getOpenOrders()` | `GET /v3/trade/order/opens` | |
| `getTradesHistory()` | `GET /v3/trade/order/trades` | |
| `getOrdersHistory()` | `GET /v3/trade/order/history` | |
| `getOrder()` | `GET /v3/trade/order/details` | Either `ordId` or `clOrdId` |
| `getOpenPositions()` | `GET /v3/trade/position/opens` | |
| `getPositionsHistory()` | `GET /v3/trade/position/history` | |
| `adjustIsolatedMargin()` | `POST /v3/trade/position/margin` | `symbol`, `amt`, `type` and, in hedge mode, `posSide` |
| `getLeverages()` | `GET /v3/position/leverages` | `symbol` |
| `setLeverage()` | `POST /v3/position/leverage` | `symbol`, `mgnMode`, `posSide`, `lever` |
| `getPositionMode()` | `GET /v3/position/mode` | |
| `setPositionMode()` | `POST /v3/position/mode` | `posMode` |
| `getPositionRiskLimit()` | `GET /v3/position/riskLimit` | `symbol` |
| `getMarginMode()` (deprecated) | `GET /v3/position/marginType` | `symbol` |
| `setMarginMode()` (deprecated) | `POST /v3/position/switchIsolated` | `symbol`, `mgnMode` |
| `getLeverage()` (deprecated) | `GET /v3/position/leverage` | `symbol` |

### Futures WebSocket

Both factories return a `ForeverWebSocket` using the Futures V3 URLs and the same [connection options](#connection-options-and-lifecycle) as Spot. Subscribe to public channels on each `open` event. For private channels, the client sends authentication on every connection and reconnection. Wait for the exchange message with `channel: 'auth'` and `data.success === true` before subscribing, including after a reconnect. [Futures WebSocket reference](https://api-docs.poloniex.com/v3/futures/websocket/)

```js
import { PoloniexFutures } from 'poloniex-api-node'

const futures = new PoloniexFutures({
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
})

const publicWs = futures.newPublicWebSocket({ automaticOpen: false })
publicWs.on('error', () => console.error('Futures public WebSocket error'))
publicWs.on('open', () => {
  publicWs.send({ event: 'subscribe', channel: ['symbol'], symbols: ['BTC_USDT_PERP'] })
})
publicWs.on('message', data => console.log(JSON.parse(data)))

const privateWs = futures.newAuthenticatedWebSocket({ automaticOpen: false })
privateWs.on('error', () => console.error('Futures private WebSocket error'))
privateWs.on('message', data => {
  const message = JSON.parse(data)
  if (message.channel === 'auth') {
    if (message.data?.success === true) {
      privateWs.send({ event: 'subscribe', channel: ['account'] })
    } else {
      console.error('Futures WebSocket authentication failed')
    }
  }
})

process.once('SIGINT', () => {
  publicWs.close()
  privateWs.close()
})

await Promise.all([publicWs.connect(), privateWs.connect()])
```

## Migrating from v3

Version 4 requires Node.js 22.13.0 or later and ships native ES modules only. Existing ESM default imports continue to work; migrate CommonJS consumers to ESM.

REST rate-limit management has been removed, including `apiCallRates`, `apiCallRateLimits` and rate queries. Applications must manage their own request frequency.

**Remove entire calls used only to query rate information.** Removing just the `getApiCallRateInfo` option would execute the underlying API request, potentially placing an order, cancelling orders or withdrawing funds. In v4, a truthy `getApiCallRateInfo` rejects locally before signing or dispatching the request.

Other changes to consider when upgrading:

- Required REST path parameters are validated before sending requests. Missing, null, empty or whitespace-only values reject locally.
- REST error properties are standardized; see [REST error handling](#rest-error-handling).
- Private WebSocket creation now throws immediately when authentication credentials are incomplete.
- WebSocket options are forwarded to `forever-websocket` with the exceptions listed under [Connection options and lifecycle](#connection-options-and-lifecycle). The default heartbeat interval is now 20 seconds, rather than 30.

See the [v4.0.0 release notes](https://github.com/dutu/poloniex-api-node/releases) for the full list of changes.

## Release notes

See [GitHub Releases](https://github.com/dutu/poloniex-api-node/releases) for release notes, including new features, bug fixes and breaking changes.

The legacy Poloniex API is no longer supported. Its historical changelog is available on the [legacy_API branch](https://github.com/dutu/poloniex-api-node/blob/legacy_API/CHANGELOG.md).

## Development

See [DEVELOPMENT.md](https://github.com/dutu/poloniex-api-node/blob/master/DEVELOPMENT.md) for development and testing instructions.

## Contributors

This project exists thanks to all the people who contribute.

* [dutu](https://github.com/dutu)
* [julesGoullee](https://github.com/julesGoullee)
* [zymnytskiy](https://github.com/zymnytskiy)
* [Wallison Santos](https://github.com/wallybh)
* [Denis Bezrukov](https://github.com/anthrax63)
* [BarnumD](https://github.com/BarnumD)
* [zunderbolt](https://github.com/zunderbolt)
* [aloysius-pgast](https://github.com/aloysius-pgast)
* [SeanRobb](https://github.com/SeanRobb)
* [Robert Valmassoi](https://github.com/valmassoi)
* [epdev](https://github.com/epdev)
* [standup75](https://github.com/standup75)
* [kevflynn](https://github.com/kevflynn)
* [Alexey Marunin](https://github.com/alexeymarunin)

## License

[MIT](LICENSE)
