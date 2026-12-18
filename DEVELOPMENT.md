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
| `npm run test:integration:authenticated` | Live authenticated API | Yes |
| `npm run test:integration` | All live integration tests | Yes |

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

### Authenticated API

Requires a **read-only API key** with both `apiKey` and `apiSecret`
environment variables set. Tests fail if either variable is missing.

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

Only the methods listed above are tested against the live exchange.

## Continuous integration

GitHub Actions runs:

- Offline unit tests on Node.js 22, 24 and 26.
- Packed-installation smoke tests on Node.js 22.

Live exchange integration tests are excluded from CI because Poloniex returns
HTTP 403 responses to requests from GitHub-hosted runners. Run them locally
from a network accepted by the exchange.
