# poloniex-api-node

[![Tests](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml/badge.svg)](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml)

**poloniex-api-node** is a Node.js wrapper for the Poloniex Spot and Futures V3 REST and WebSocket APIs, supporting HMAC-SHA256 and Ed25519 authentication.

## Contents

* [Installation](#installation)
* [Quick start](#quick-start)
* [Configuration](#configuration)
* [REST API](#rest-api)
* [WebSocket API](#websocket-api)
* [REST API methods](#rest-api-methods)
  * [Spot](#spot-rest-methods)
  * [Futures V3](#futures-rest-methods)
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

Version 4 uses native ES modules (ESM). Use a `.mjs` file or set `"type": "module"` in your project's `package.json`.

## Quick start

The package exports two independent clients:

| Export | API |
| --- | --- |
| `PoloniexSpot` | [Spot](https://api-docs.poloniex.com/spot/) |
| `PoloniexFutures` | [Futures V3](https://api-docs.poloniex.com/v3/futures/) |

Use named imports in new applications. The existing default export is the same class as `PoloniexSpot`; existing Spot applications require no import changes when upgrading from v4.0.0.

### Public REST requests

No credentials are required.

```js
import { PoloniexSpot, PoloniexFutures } from 'poloniex-api-node'

const spot = new PoloniexSpot()
const futures = new PoloniexFutures()

const spotBook = await spot.getOrderBook({ symbol: 'BTC_USDT' })
const futuresBook = await futures.getOrderBook({ symbol: 'BTC_USDT_PERP' })

console.log(spotBook)
console.log(futuresBook.data)
```

### Authenticated REST requests

Set the `apiKey` and `apiSecret` environment variables to your HMAC-SHA256 credentials.

```js
import { PoloniexSpot, PoloniexFutures } from 'poloniex-api-node'

const credentials = {
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
}

const spot = new PoloniexSpot(credentials)
const futures = new PoloniexFutures(credentials)

console.log(await spot.getAccountsBalances())

const balance = await futures.getAccountBalance()

console.log(balance.data)
```

This example uses one API key with read access to both products. You can also configure each client with different credentials. Grant only the permissions needed by the application, and never commit or log API credentials.

See [WebSocket API](#websocket-api) for streaming connections.

## Configuration

### Constructor

Both clients accept the same optional constructor options.

| Option | Description | Default |
| --- | --- | --- |
| `apiKey` | Poloniex API key identifier | None |
| `apiSecret` | HMAC-SHA256 signing secret | None |
| `ed25519PrivateKey` | Ed25519 private key (PKCS#8 PEM string, buffer or private `KeyObject`) | None |
| `recvWindow` | Maximum age of a signed REST request, in ms | Header omitted |
| `restTimeout` | HTTP transport timeout for REST requests, in ms | Axios default (normally no timeout) |

`recvWindow` applies only to authenticated REST requests and is validated by Poloniex. `restTimeout` applies to all REST requests. WebSocket timeouts are configured separately when creating a connection.

### Authentication

| Access | Credentials |
| --- | --- |
| Public | None |
| HMAC-SHA256 | `apiKey` and `apiSecret` |
| Ed25519 | `apiKey` and `ed25519PrivateKey` |

Both clients support HMAC-SHA256 and Ed25519 for private REST requests and WebSockets. The API key must have access to the relevant product and operations.

Configure one signing method per instance. If both signing credentials are supplied, the following precedence applies:

| Client | REST | WebSocket |
| --- | --- | --- |
| Spot | Ed25519 | HMAC-SHA256 |
| Futures V3 | Ed25519 | Ed25519 |

### Ed25519 authentication

Register the public key with Poloniex and supply the matching private key to the constructor. The private key is validated locally when the client is constructed; it is never sent to Poloniex.

See [ED25519.md](https://github.com/dutu/poloniex-api-node/blob/master/ED25519.md) for key generation, registration and examples for both clients.

## REST API

### Request parameters and responses

All REST methods return a Promise. Pass request parameters in a single object using the exact names from the [Spot REST reference](https://api-docs.poloniex.com/spot/) or [Futures V3 REST reference](https://api-docs.poloniex.com/v3/futures/api/). Methods that do not require parameters can be called without arguments.

The clients return the exchange response without normalizing its format:

* Spot returns the endpoint's response data.
* Futures V3 returns the full response envelope, including its `code`, `msg` and `data` fields. Read `response.data` for the result. A top-level exchange error code rejects the request even if the HTTP status is 200.

Futures `createMultipleOrders()` takes an array of order objects rather than a parameter object. See [Futures REST methods](#futures-rest-methods).

### Rate limits

The library does not implement rate limiting, throttling or automatic retries. Applications must manage their request frequency according to the exchange limits for each API and account.

See [Spot rate limits](https://api-docs.poloniex.com/spot/api/#rate-limits) and the [Futures V3 REST reference](https://api-docs.poloniex.com/v3/futures/api/).

### REST error handling

Failed requests reject with a standard JavaScript `Error`. The following properties are available when applicable; otherwise they are `undefined`.

| Property | Type | Description |
| --- | --- | --- |
| `message` | string | HTTP status and available exchange detail, or a transport error message |
| `code` | number or string | Exchange error code, or the underlying request or network error code |
| `status` | number | HTTP response status |
| `statusText` | string | HTTP response status text |
| `retryAfter` | string | Raw `Retry-After` header (seconds or HTTP date) |
| `method` | string | HTTP request method |
| `path` | string | API endpoint path |

The original type of `code` is preserved; check `status` independently. For Futures, an exchange rejection can have `status === 200`. Successful batch responses can contain individual failures.

- HTTP redirects are not followed.
- Error details are filtered on a best-effort basis to reduce credential exposure; HTTP 401 and 403 errors omit the response body message. Do not assume error messages are safe to log or share.
- After a timeout or transport failure, state-changing requests might already have been processed. Verify the outcome before retrying orders, cancellations, position changes, transfers or withdrawals.

See [Spot error codes](https://api-docs.poloniex.com/spot/error-code) and [Futures V3 error codes](https://api-docs.poloniex.com/v3/futures/error).

## WebSocket API

Both clients provide the same factory methods:

* `newPublicWebSocket(options)` — public market data.
* `newAuthenticatedWebSocket(options)` — private account data.

Each returns an independent [ForeverWebSocket](https://github.com/dutu/forever-websocket) instance. Connections open automatically by default; set `automaticOpen: false` to register handlers before calling `connect()`. Objects sent with `ws.send()` are automatically serialized to JSON.

The clients use different exchange endpoints, channels and symbols. For example:

| | Spot | Futures V3 |
| --- | --- | --- |
| Public channel | `symbols` | `symbol` |
| Example symbol | `BTC_USDT` | `BTC_USDT_PERP` |
| Private account channel | `balances` | `account` |

### Public channels

No credentials are required. Subscribe on every `open` event to restore subscriptions after reconnecting.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const spot = new PoloniexSpot()
const ws = spot.newPublicWebSocket({ automaticOpen: false })

ws.on('error', () => console.error('WebSocket error'))

ws.on('open', () => {
  ws.send({ event: 'subscribe', channel: ['symbols'], symbols: ['BTC_USDT'] })
})

ws.on('message', (data) => {
  console.log(JSON.parse(data))
})

process.once('SIGINT', () => ws.close())

await ws.connect()
```

For Futures, use `PoloniexFutures` and replace the example channel and symbol with `symbol` and `BTC_USDT_PERP`, respectively.

### Authenticated channels

The client must have `apiKey` and either `apiSecret` or `ed25519PrivateKey`. Incomplete credentials cause `newAuthenticatedWebSocket()` to throw synchronously, before creating the socket.

Authentication is sent automatically on every connection and reconnection. Wait for a successful `auth` response before subscribing or sending private commands.

```js
import { PoloniexSpot } from 'poloniex-api-node'

const spot = new PoloniexSpot({
  apiKey: process.env.apiKey,
  apiSecret: process.env.apiSecret
})

const ws = spot.newAuthenticatedWebSocket({ automaticOpen: false })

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

For Futures, use `PoloniexFutures` and replace `balances` with `account` in the subscription and message handler. Ed25519-configured clients use the same factory methods and event handling. Avoid logging sensitive account data in production.

### Connection options and lifecycle

Both factories accept options from `forever-websocket` 2. Invalid timer and reconnection options throw a `RangeError`.

| Option | Description | Default |
| --- | --- | --- |
| `automaticOpen` | Open the connection immediately | `true` |
| `reconnect` | Reconnection configuration; `null` disables reconnecting | Enabled |
| `ping` | Heartbeat configuration; `null` disables heartbeats | Poloniex JSON ping every 20 seconds |
| `connectTimeout` | Connection establishment timeout, in ms | No timeout |
| `timeout` | Inactivity timeout, in ms | No timeout |

Use `await ws.connect()` to initiate a connection when automatic opening is disabled. Call `ws.close()` when the connection is no longer needed; it closes without attempting to reconnect.

`ws.readyState` is `undefined` when no underlying WebSocket is attached, including after a closed connection has been released.

Register an `error` listener to observe socket errors. Automatic recovery from recoverable errors works even without a listener. The underlying library governs retry timing and lifecycle events. See the [forever-websocket connection lifecycle](https://github.com/dutu/forever-websocket/blob/v2.0.0/ADVANCED_USAGE.md#connection-lifecycle).

The wrapper selects the Poloniex endpoint and ignores `createWebSocket`, `createConnection` and `followRedirects`. See the [forever-websocket constructor options](https://github.com/dutu/forever-websocket/tree/v2.0.0#constructor) for the full list of options.

### Subscription management

Use `ws.send()` for subscription commands on an open connection, and restore subscriptions after reconnecting. Private subscriptions require successful authentication first.

For example, Spot supports:

```js
ws.send({ event: 'subscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe_all' })
ws.send({ event: 'list_subscriptions' })
```

See the [Spot WebSocket reference](https://api-docs.poloniex.com/spot/websocket/) and [Futures V3 WebSocket reference](https://api-docs.poloniex.com/v3/futures/websocket/) for supported commands, channels and message formats.

### Spot-specific WebSocket behavior

**Trading requests.** After authentication, Spot supports `createOrder`, `cancelOrders` and `cancelAllOrders` events with a `params` object containing the operation's parameters. Use the optional string `id` to match replies in the `message` handler. Do not automatically replay trading requests after reconnecting; the exchange may have processed a request even if no reply was received. See [Spot trading requests](https://api-docs.poloniex.com/spot/websocket/trade-request).

**Order book management.** The wrapper does not maintain a local order book. For Spot `book_lv2`, initialize from a snapshot, apply updates in sequence for each symbol and check that each update's `lastId` matches the preceding message's `id`. After a sequence gap or reconnect, discard the stale book, resubscribe and wait for a fresh snapshot. See [Spot Book Level 2](https://api-docs.poloniex.com/spot/websocket/market-data#book-level-2). Consult the Futures WebSocket reference for its own order book format and sequencing requirements.

## REST API methods

### Spot REST methods

Each method links to its corresponding Poloniex endpoint documentation. Calling `cancelAllOrders()` or `cancelAllSmartOrders()` without filters cancels all applicable orders.

#### Public API Methods

##### Reference Data
* [`getSymbols`](https://api-docs.poloniex.com/spot/api/public/reference-data#symbol-information) - symbol and trading information
* [`getCurrencies`](https://api-docs.poloniex.com/spot/api/public/reference-data#currency-information) - supported currencies
* [`getCurrenciesV2`](https://api-docs.poloniex.com/spot/api/public/reference-data#currencyv2-information) - currency metadata per network; optional `currency` filter
* [`getTimestamp`](https://api-docs.poloniex.com/spot/api/public/reference-data#system-timestamp) - exchange server time

##### Market Data
* [`getPrices`](https://api-docs.poloniex.com/spot/api/public/market-data#prices) - latest trade prices
* [`getMarkPrice`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price) - mark price for cross-margin symbols
* [`getMarkPriceComponents`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price-components) - mark price components
* [`getOrderBook`](https://api-docs.poloniex.com/spot/api/public/market-data#order-book) - order book for a symbol
* [`getCandles`](https://api-docs.poloniex.com/spot/api/public/market-data#candles) - OHLC candles for a symbol and interval
* [`getTrades`](https://api-docs.poloniex.com/spot/api/public/market-data#trades) - recent trades
* [`getTicker`](https://api-docs.poloniex.com/spot/api/public/market-data#ticker) - 24-hour ticker data

##### Margin
* [`getCollateralInfo`](https://api-docs.poloniex.com/spot/api/public/margin#collateral-info) - currency collateral information
* [`getBorrowRatesInfo`](https://api-docs.poloniex.com/spot/api/public/margin#borrow-rates-info) - borrow rates for currencies and tiers

#### Authenticated API Methods
##### Accounts
* [`getAccountsInfo`](https://api-docs.poloniex.com/spot/api/private/account#account-information) - account information
* [`getAccountsBalances`](https://api-docs.poloniex.com/spot/api/private/account#all-account-balances) - account IDs, types and balances
* [`getAccountsActivity`](https://api-docs.poloniex.com/spot/api/private/account#account-activity) - account activity history, including rebates and staking
* [`accountsTransfer`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer) - transfer funds between accounts
* [`getAccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer-records) - account transfer history
* [`getFeeInfo`](https://api-docs.poloniex.com/spot/api/private/account#fee-info) - account fee rates
* [`getAccountsInterestHistory`](https://api-docs.poloniex.com/spot/api/private/account#interest-history) - margin interest history, with pagination and time filters

##### Subaccounts
* [`getSubaccountsInfo`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-information) - accounts within an account group
* [`getSubaccountsBalances`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-balances) - subaccount balances by currency and account type
* [`subaccountsTransfer`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer) - transfer funds within an account group
* [`getSubaccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer-records) - subaccount transfer history

##### Wallets
* [`getDepositAddresses`](https://api-docs.poloniex.com/spot/api/private/wallet#deposit-addresses) - deposit addresses
* [`getWalletsActivityRecords`](https://api-docs.poloniex.com/spot/api/private/wallet#wallets-activity-records) - deposit and withdrawal history
* [`createNewCurrencyAddress`](https://api-docs.poloniex.com/spot/api/private/wallet#new-currency-address) - create a currency deposit address
* [`withdrawCurrency`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency) - submit a withdrawal
* [`withdrawCurrencyV2`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency-v2) - submit an on-chain withdrawal or transfer to a Poloniex or HTX account

##### Margin
* [`getMarginAccountInfo`](https://api-docs.poloniex.com/spot/api/private/margin#account-margin) - margin account information
* [`getMarginBorrowStatus`](https://api-docs.poloniex.com/spot/api/private/margin#borrow-status) - currency borrow status
* [`getMarginMaxSize`](https://api-docs.poloniex.com/spot/api/private/margin#maximum-buysell-amount) - maximum available buy or sell size

##### Orders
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

##### Smart Orders
* [`createSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#create-order) - create a smart order
* [`replaceSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-replace-order) - cancel and replace an untriggered smart order
* [`getSmartOpenOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#open-orders) - pending smart orders
* [`getSmartOrderDetails`](https://api-docs.poloniex.com/spot/api/private/smart-order#order-details) - smart order status
* [`cancelSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-order-by-id) - cancel a smart order
* [`cancelBatchSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-multiple-orders-by-id) - cancel smart orders by ID
* [`cancelAllSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-all-orders) - cancel all smart orders, optionally filtered

##### Order History
* [`getOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#orders-history) - historical orders
* [`getSmartOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#smart-orders-history) - historical smart orders

##### Trades
* [`getTradesHistory`](https://api-docs.poloniex.com/spot/api/private/trade#trade-history) - account trade history
* [`getOrderTrades`](https://api-docs.poloniex.com/spot/api/private/trade#trades-by-order-id) - trades for a specific order

### Futures REST methods

The tables list each method, its endpoint and required parameters. For optional filters and accepted values, see the [Futures V3 REST reference](https://api-docs.poloniex.com/v3/futures/api/). Fields required only for certain order or position modes are noted separately.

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

## Migrating from v3

Version 4 requires Node.js 22.13.0 or later and native ESM. Migrate CommonJS consumers to ESM; existing default imports still reference the Spot client.

REST rate-limit management has been removed, including `apiCallRates`, `apiCallRateLimits` and rate queries. Applications must manage their own request frequency.

**Remove entire calls used only to query rate information.** Removing just the `getApiCallRateInfo` option would execute the underlying API request, potentially placing an order, cancelling orders or withdrawing funds. In v4, a truthy `getApiCallRateInfo` rejects locally before signing or dispatching the request.

Other changes to consider when upgrading:

- Required REST path parameters are validated before sending requests. Missing, null, empty or whitespace-only values reject locally.
- REST error properties are standardized; see [REST error handling](#rest-error-handling).
- Private WebSocket creation now throws immediately when authentication credentials are incomplete.
- WebSocket options are forwarded to `forever-websocket` with the exceptions listed under [Connection options and lifecycle](#connection-options-and-lifecycle). The default heartbeat interval is now 20 seconds, rather than 30.

See the [v4.0.0 release notes](https://github.com/dutu/poloniex-api-node/releases/tag/v4.0.0) for the full list of changes.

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
