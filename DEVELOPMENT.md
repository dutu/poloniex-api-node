# Development

Requires Node.js >=22.13.0 and npm. No build step is required.

Install dependencies from the repository root:

    npm ci

## Testing

Tests use the native Node.js test runner and strict assertions.

| Command | Scope | API credentials |
| --- | --- | --- |
| `npm test` | Offline unit tests | No |
| `npm run test:integration:public` | Live public API | No |
| `npm run test:integration:authenticated` | Live HMAC-authenticated REST and WebSocket API | HMAC |
| `npm run test:integration:ed25519` | Live Ed25519-authenticated REST and WebSocket API | Ed25519 |
| `npm run test:integration` | All live integration tests | HMAC required, Ed25519 optional |

Use `npm test` for offline testing. Running `node --test` directly also
discovers integration tests.

## Live exchange integration tests

Integration tests require internet access and connect directly to Poloniex.

**All live integration tests are read-only.** No orders are placed,
modified or cancelled. No transfers, withdrawals or other account changes
are performed.

### Public API

No credentials required.

| Category | Methods |
| --- | --- |
| Reference data | `getSymbols()`, `getCurrencies()`, `getTimestamp()` |
| Market prices | `getPrices()`, `getMarkPrice()`, `getMarkPriceComponents()` |
| Market data | `getOrderBook()`, `getCandles()`, `getTrades()`, `getTicker()` |
| Margin | `getCollateralInfo()`, `getBorrowRatesInfo()` |
| WebSocket | `newPublicWebSocket()` |

The WebSocket test verifies connection establishment, subscription to
the `symbols` channel, heartbeat response and connection closure.

### HMAC-authenticated API

Set `apiKey` and `apiSecret` to your **read-only HMAC API key** and its
matching secret. Export both variables in the same shell where you run the
tests so the Node.js test process can read them.

```bash
export apiKey apiSecret
npm run test:integration:authenticated
```

Tests fail if either variable is missing or blank.

| Category | Methods |
| --- | --- |
| Accounts | `getAccountsInfo()`, `getAccountsBalances()`, `getAccountsActivity()` |
| Transfers | `getAccountsTransferRecords()` |
| Fees | `getFeeInfo()` |
| Wallets | `getDepositAddresses()` |
| Margin | `getMarginAccountInfo()`, `getMarginBorrowStatus()`, `getMarginMaxSize()` |
| WebSocket | `newAuthenticatedWebSocket()` |

Account balances are tested both for all accounts and for a single account.

The WebSocket test verifies connection establishment, authentication,
subscription to the `balances` channel, heartbeat response and
connection closure.

### Ed25519-authenticated API

The REST test calls [`GET /accounts`](https://api-docs.poloniex.com/spot/api/private/account#account-information)
through `getAccountsInfo()` and checks that the response contains account IDs.
The WebSocket test checks authentication, subscription to the `balances` channel,
heartbeat response and connection closure.
Use a read-only Spot API key with the Ed25519 public key registered in Poloniex.
Set `POLONIEX_ED25519_API_KEY` to that API key and `POLONIEX_ED25519_KEY_FILE`
to the path of its matching PKCS#8 PEM private key outside the repository.
Export both variables in the same shell where you run the tests.

```bash
export POLONIEX_ED25519_API_KEY POLONIEX_ED25519_KEY_FILE
npm run test:integration:ed25519
```

The tests skip when both variables are unset and fail when only one is supplied.
The standalone command runs with Ed25519 credentials alone. The combined
integration command also runs these tests when both variables are set.

## Continuous integration

GitHub Actions runs:

- Offline unit tests on Node.js 22, 24 and 26.
- Packed-installation smoke tests on Node.js 22.

Live exchange integration tests are excluded from CI because Poloniex returns
HTTP 403 responses to requests from GitHub-hosted runners. Run them locally
from a network accepted by the exchange.
