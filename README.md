poloniex-api-node
=======
[![Tests](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml/badge.svg)](https://github.com/dutu/poloniex-api-node/actions/workflows/nodejs-ci.yml) 


**poloniex-api-node** is a simple node.js wrapper for Poloniex REST and WebSocket API.

### Contents
* [Changelog](#changelog)
* [Install](#install)
* [Development](https://github.com/dutu/poloniex-api-node/blob/master/DEVELOPMENT.md)
* [Usage](#usage)
	* [Constructor](#constructor)
	* [REST API](#rest-api)
	* [WebSocket API](#websocket-api)
* [Contributors](#contributors)
* [License](#license)

# Changelog

See detailed [GitHub Releases](https://github.com/dutu/poloniex-api-node/releases)

## Breaking changes in v4.0.0 (unreleased)

Version 4 ships as ES modules (ESM) only and drops official CommonJS support.
Existing default imports from `poloniex-api-node` continue to work.

Version 4 removes REST rate-limit management. See [Rate limits](#rate-limits) before migrating calls that queried request rates.

## Breaking changes introduced in version 3.0.0

Legacy Poloniex API is no longer supported.
Poloniex has announced that **the legacy API is slated to be decommissioned on Jan 31st, 2023**.
Module supporting the legacy API has been moved to [branch legacy_API](https://github.com/dutu/poloniex-api-node/tree/legacy_API), and it is not longer maintained. 

# Install

Requires Node.js 22.13.0 or later.

    npm install poloniex-api-node

For v4, use `"type": "module"` in your project's `package.json` and import the default export.

```js
import Poloniex from 'poloniex-api-node'

const poloniex = new Poloniex()
```

# Usage

## Constructor

* `new Poloniex({ apiKey, apiSecret, ed25519PrivateKey, recvWindow, restTimeout })`

Supply `apiKey` and `apiSecret` for the default HMAC-SHA256 authentication on
private REST and WebSocket requests. Public endpoints require no credentials.

`recvWindow` optionally sets the maximum age in milliseconds that Poloniex will
accept for a signed REST request. The client sends it as a header on authenticated
REST requests when supplied and omits the header otherwise. Poloniex validates
the value.
See [Poloniex REST authentication](https://api-docs.poloniex.com/spot/api/#authentication).

`restTimeout` sets the Axios transport timeout in milliseconds for all public
and authenticated REST requests. When omitted, Axios uses its configured default,
normally `0` (no timeout). This option is independent of `recvWindow` and the
WebSocket inactivity timeout. See [Axios request configuration](https://github.com/axios/axios#request-config).

Examples:

```js
const poloniex = new Poloniex({
  apiKey: 'myKey',
  apiSecret: 'mySecret',
  recvWindow: 1500,
  restTimeout: 5000
})
```

### Ed25519 REST authentication

Register the Ed25519 public key with your Poloniex API key and supply the matching
private key as `ed25519PrivateKey`. This option accepts a PKCS#8 PEM string or
buffer, or a Node.js private `KeyObject`. The client validates the key when
constructed and uses it to sign private REST requests. [Poloniex REST authentication](https://api-docs.poloniex.com/spot/api/#authentication)

```js
import { readFileSync } from 'node:fs'
import Poloniex from 'poloniex-api-node'

const poloniex = new Poloniex({
  apiKey: process.env.POLONIEX_ED25519_API_KEY,
  ed25519PrivateKey: readFileSync(process.env.POLONIEX_ED25519_KEY_FILE)
})

const balances = await poloniex.getAccountsBalances()
```

Use a separate client with an HMAC API key and secret for
[private WebSocket connections](#authenticated-channels) when your REST client
uses a different API key for Ed25519 authentication.

## REST API

### Rate limits

This library does not implement rate limiting, request throttling or automatic retries. Applications are responsible for managing request frequency according to the [Poloniex API rate limits](https://api-docs.poloniex.com/spot/api/#rate-limits) applicable to their account and IP address.

**Migrating from v3** — Remove entire calls that only queried rate information. Removing just `getApiCallRateInfo` would submit the actual request, including any order, cancellation or withdrawal. In v4, a truthy value rejects the Promise locally before signing or sending the request.

### Methods

Pass request parameters in a single object. Methods that need no parameters can be called without arguments.

[Official Poloniex API documentation](https://api-docs.poloniex.com/spot/) lists all valid **Request Parameters** for API calls.
When a **Request Parameter** needs to be included, a property with the exact same name needs to be added to the object parameter.


All methods return a promise.

Example:

```js
import Poloniex from 'poloniex-api-node'
let poloniex = new Poloniex({ apiKey: 'myKey', apiSecret: 'mySecret' })

const tradesHistory = poloniex.getTradesHistory({ limit: 1000, symbols: 'BTC_USDT' })
  .then((result) => console.log(result))
  .catch((err) => console.log(err))
```

### REST error handling

Failed REST requests reject with a standard JavaScript `Error` with its usual
`name` and `stack`. Unavailable properties are `undefined`.
Public and authenticated REST requests reject with the redirect's HTTP status
without following it.

| Property | Type | Description |
| --- | --- | --- |
| `message` | string | HTTP status with exchange detail, or a transport error description |
| `code` | number or string | Poloniex error code when supplied, otherwise the underlying request or network error code |
| `status` | number | HTTP response status |
| `statusText` | string | HTTP response status text when supplied |
| `retryAfter` | string | Raw `Retry-After` header, which can contain seconds or an HTTP date |
| `method` | string | HTTP request method |
| `path` | string | API endpoint path, including any path parameter used in the endpoint |

`code` keeps its original type. Use `status` to check the HTTP status separately.
Failures without an HTTP response have no HTTP status or retry metadata.
Error message filtering is best-effort. Free-form messages can still contain
sensitive data. HTTP 401 and 403 errors omit the response body message, and
string codes and `Retry-After` values are screened for credential echoes.
Errors raised locally, such as a missing required path parameter, have their
usual validation message. Successful calls return the response data, including
individual successes and failures within a batch. See the [official Poloniex error codes](https://api-docs.poloniex.com/spot/error-code).

```js
async function submitOrder(poloniex, order) {
  try {
    return await poloniex.createOrder(order)
  } catch (error) {
    if (error.code === 21709 || error.code === '21709') {
      console.error('Insufficient balance')
    } else if (error.status === 429) {
      console.error('Rate limited', error.retryAfter ?? 'No Retry-After header')
    } else if (error.status === undefined && error.code === 'ECONNRESET') {
      console.error('Connection reset', error.method, error.path)
    }
    throw error
  }
}
```

Applications decide whether and when to retry and how to interpret `Retry-After`.
After a timeout or connection failure, Poloniex may already have processed a
state-changing request. Verify the outcome before resubmitting an order,
cancellation, transfer, or withdrawal.

### Public API Methods

#### Reference Data
* [`getSymbols`](https://api-docs.poloniex.com/spot/api/public/reference-data#symbol-information) - get symbols and their trade info
* [`getCurrencies`](https://api-docs.poloniex.com/spot/api/public/reference-data#currency-information) - get supported currencies
* [`getCurrenciesV2`](https://api-docs.poloniex.com/spot/api/public/reference-data#currencyv2-information) - get currencies with per-network metadata. Call `getCurrenciesV2()` for all currencies or `getCurrenciesV2({ currency: 'USDT' })` for one.
* [`getTimestamp`](https://api-docs.poloniex.com/spot/api/public/reference-data#system-timestamp) - get current server time

#### Market Data
 * [`getPrices`](https://api-docs.poloniex.com/spot/api/public/market-data#prices) - get the latest trade price for symbols
 * [`getMarkPrice`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price) - get the latest mark price for cross margin symbols
 * [`getMarkPriceComponents`](https://api-docs.poloniex.com/spot/api/public/market-data#mark-price-components) - get components of the mark price for a given symbol
 * [`getOrderBook`](https://api-docs.poloniex.com/spot/api/public/market-data#order-book) - get the order book for a given symbol
 * [`getCandles`](https://api-docs.poloniex.com/spot/api/public/market-data#candles) - returns OHLC for a symbol at given timeframe (interval)
 * [`getTrades`](https://api-docs.poloniex.com/spot/api/public/market-data#trades) - returns a list of recent trades
 * [`getTicker`](https://api-docs.poloniex.com/spot/api/public/market-data#ticker) - returns ticker in last 24 hours for all symbols

#### Margin
 * [`getCollateralInfo`](https://api-docs.poloniex.com/spot/api/public/margin#collateral-info) - get collateral information for currencies
 * [`getBorrowRatesInfo`](https://api-docs.poloniex.com/spot/api/public/margin#borrow-rates-info) - get borrow rates information for all tiers and currencies


### Authenticated API Methods
#### Accounts
 * [`getAccountsInfo`](https://api-docs.poloniex.com/spot/api/private/account#account-information) - get a list of all accounts of a use
 * [`getAccountsBalances`](https://api-docs.poloniex.com/spot/api/private/account#all-account-balances) - get a list of accounts of a user with each account’s id, type and balances
 * [`getAccountsActivity`](https://api-docs.poloniex.com/spot/api/private/account#account-activity) - get a list of activities such as airdrop, rebates, staking, credit/debit adjustments, and other (historical adjustments)
 * [`accountsTransfer`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer) - transfer amount of currency from an account to another account for a user
 * [`getAccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/account#accounts-transfer-records) - get a list of transfer records of a user
 * [`getFeeInfo`](https://api-docs.poloniex.com/spot/api/private/account#fee-info) - get fee rate
 * [`getAccountsInterestHistory`](https://api-docs.poloniex.com/spot/api/private/account#interest-history) - get margin interest records with optional pagination and time filters

#### Subaccounts
 * [`getSubaccountsInfo`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-information) - get a list of all the accounts within an Account Group for a user
 * [`getSubaccountsBalances`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-balances) - get balances information by currency and account type
 * [`subaccountsTransfer`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer) - transfer amount of currency from an account and account type to another account and account type among the accounts in the account group
 * [`getSubaccountsTransferRecords`](https://api-docs.poloniex.com/spot/api/private/subaccount#subaccount-transfer-records) - get a list of transfer records of a user

#### Wallets
 * [`getDepositAddresses`](https://api-docs.poloniex.com/spot/api/private/wallet#deposit-addresses) - get deposit addresses for a user
 * [`getWalletsActivityRecords`](https://api-docs.poloniex.com/spot/api/private/wallet#wallets-activity-records) - get deposit and withdrawal activity history
 * [`createNewCurrencyAddress`](https://api-docs.poloniex.com/spot/api/private/wallet#new-currency-address) - Create a new address for a currency
 * [`withdrawCurrency`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency) - immediately places a withdrawal for a given currency
 * [`withdrawCurrencyV2`](https://api-docs.poloniex.com/spot/api/private/wallet#withdraw-currency-v2) - submit an on-chain withdrawal or transfer to a Poloniex or HTX account using the v2 request parameters

#### Margin
 * [`getMarginAccountInfo`](https://api-docs.poloniex.com/spot/api/private/margin#account-margin) - get account margin information
 * [`getMarginBorrowStatus`](https://api-docs.poloniex.com/spot/api/private/margin#borrow-status) - get borrow status of currencies
 * [`getMarginMaxSize`](https://api-docs.poloniex.com/spot/api/private/margin#maximum-buysell-amount) - get maximum and available buy/sell amount for a given symbol

#### Orders
 * [`createOrder`](https://api-docs.poloniex.com/spot/api/private/order#create-order) - create an order for an account
 * [`createBatchOrders`](https://api-docs.poloniex.com/spot/api/private/order#create-multiple-orders) - create multiple orders via a single request
 * [`replaceOrder`](https://api-docs.poloniex.com/spot/api/private/order#cancel-replace-order) - cancel an existing active order, new or partially filled, and place a new order
 * [`getOpenOrders`](https://api-docs.poloniex.com/spot/api/private/order#open-orders) - get a list of active orders for an account
 * [`getOrderDetails`](https://api-docs.poloniex.com/spot/api/private/order#order-details) - get an order’s status
 * [`cancelOrder`](https://api-docs.poloniex.com/spot/api/private/order#cancel-order-by-id) - cancel an active order
 * [`cancelBatchOrders`](https://api-docs.poloniex.com/spot/api/private/order#cancel-multiple-orders-by-ids) - batch cancel one or many active orders in an account by IDs
 * [`cancelAllOrders`](https://api-docs.poloniex.com/spot/api/private/order#cancel-all-orders) - cancel all orders in an account. The client signs and sends `{}` when called without filters.
 * [`setKillSwitch`](https://api-docs.poloniex.com/spot/api/private/order#kill-switch) - set a timer that cancels all regular and smartorders after the timeout has expired
 * [`getKillSwitchStatus`](https://api-docs.poloniex.com/spot/api/private/order#kill-switch-status) - get status of kill switch

#### Smart Orders
 * [`createSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#create-order) - create a smart order for an account
 * [`replaceSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-replace-order) - cancel an existing untriggered smart order and place a new smart order
 * [`getSmartOpenOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#open-orders) - get a list of (pending) smart orders for an account
 * [`getSmartOrderDetails`](https://api-docs.poloniex.com/spot/api/private/smart-order#order-details) - get a smart order’s status
 * [`cancelSmartOrder`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-order-by-id) - cancel a smart order
 * [`cancelBatchSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-multiple-orders-by-id) - batch cancel one or many smart orders in an account by IDs
 * [`cancelAllSmartOrders`](https://api-docs.poloniex.com/spot/api/private/smart-order#cancel-all-orders) - batch cancel all smart orders in an account. The client signs and sends `{}` when called without filters.

#### Order History
 * [`getOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#orders-history) - get a list of historical orders in an account
 * [`getSmartOrdersHistory`](https://api-docs.poloniex.com/spot/api/private/order-history#smart-orders-history) - get a list of historical smart orders in an account

#### Trades
 * [`getTradesHistory`](https://api-docs.poloniex.com/spot/api/private/trade#trade-history) - get a list of all trades for an account
 * [`getOrderTrades`](https://api-docs.poloniex.com/spot/api/private/trade#trades-by-order-id) - get a list of all trades for an order specified by its orderId


## WebSocket API

`newPublicWebSocket(options)` and `newAuthenticatedWebSocket(options)` return a
`ForeverWebSocket` and connect immediately by default. Both send `{"event":"ping"}`
every 20 seconds. Supply a custom `ping` object to replace the heartbeat or
`ping: null` to disable it.

Options such as `timeout` and `connectTimeout` pass through to
[forever-websocket](https://github.com/dutu/forever-websocket#constructor).
See its documentation for configuration details and defaults. The wrapper selects
the Poloniex endpoint and ignores `createWebSocket`, `createConnection` and
`followRedirects`. Use `reconnect: null` to disable automatic reconnection.

Send Poloniex commands with `ws.send()`, which serializes JavaScript objects to
JSON.

### Public channels

Public WebSockets are available with any credential configuration.
Set `automaticOpen: false` to defer connecting until you call `connect()`.
Subscribe to [public channels](https://api-docs.poloniex.com/spot/websocket/reference-data) on each `open`.

```js
import Poloniex from 'poloniex-api-node'

const ws = new Poloniex().newPublicWebSocket({
  automaticOpen: false,
  ping: { interval: 15000, data: { event: 'ping' } }
})
ws.on('error', () => console.error('Public WebSocket error'))
ws.on('open', () => {
  ws.send({ event: 'subscribe', channel: ['symbols'], symbols: ['BTC_USDT'] })
})
await ws.connect()
```

### Authenticated channels

`newAuthenticatedWebSocket()` requires both `apiKey` and `apiSecret` for HMAC
authentication, regardless of the REST signing method. If either credential is
missing, the method throws synchronously before creating the socket, even with
`automaticOpen: false`.

The wrapper sends a freshly signed authentication request on every open, including
after reconnection. Wait for successful authentication before subscribing to
[private channels](https://api-docs.poloniex.com/spot/websocket/authentication).

```js
import Poloniex from 'poloniex-api-node'

const { apiKey, apiSecret } = process.env
const ws = new Poloniex({ apiKey, apiSecret }).newAuthenticatedWebSocket()
ws.on('error', () => console.error('Private WebSocket error'))
ws.on('message', data => {
  const message = JSON.parse(data)
  if (message.channel === 'auth' && message.data?.success === true) {
    ws.send({ event: 'subscribe', channel: ['balances'] })
  }
})
```

### Subscription management

Use the following commands on an open connection. Your application must restore
its subscriptions after each reconnect. For private channels, wait for a
successful authentication response on the new connection before subscribing.
See [Poloniex subscription commands](https://api-docs.poloniex.com/spot/websocket/#subscriptions).

```js
ws.send({ event: 'subscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe', channel: ['book_lv2'], symbols: ['BTC_USDT'] })
ws.send({ event: 'unsubscribe_all' })
ws.send({ event: 'list_subscriptions' })
```

### Trading requests

After the private WebSocket authenticates successfully, send a request with an
`event` (`createOrder`, `cancelOrders`, or `cancelAllOrders`) and a `params`
object containing the corresponding REST operation's parameters. Use the optional
string `id` to match replies to requests in your application's `message` handler.
See [Poloniex WebSocket trading requests](https://api-docs.poloniex.com/spot/websocket/trade-request).

```js
ws.send({
  event: 'createOrder',
  params: { symbol: 'BTC_USDT', side: 'BUY', type: 'LIMIT', price: '40000', quantity: '0.001' },
  id: 'request-1'
})
```

Do not automatically replay trading requests after reconnecting. The exchange may
have executed a request even if your application received no reply.

### Order book management

The wrapper delivers exchange messages unchanged through the `message` event.
For `book_lv2`, your application must initialize or replace its local book from
each snapshot and apply incremental updates in sequence. For each symbol, check
that each update's `lastId` matches the previous message's `id`. After a gap or
reconnect, discard the stale book, resubscribe, and wait for a fresh snapshot
before applying more updates. See [Poloniex Book Level 2](https://api-docs.poloniex.com/spot/websocket/market-data#book-level-2).

# Contributors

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

# License

[MIT](LICENSE)
