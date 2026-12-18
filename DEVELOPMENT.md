# Development

Node.js runs the JavaScript in `src/` directly. No build step is required.
From the repository root, install the locked dependencies with the npm bundled with Node.js 22, 24 or 26.

    npm ci

Tests use the native Node.js test runner and strict assertions.

| Command | Tests |
| --- | --- |
| `npm test` | Offline unit tests |
| `npm run test:integration:public` | Live public REST and WebSocket tests |
| `npm run test:integration:authenticated` | Live read-only account and WebSocket tests |
| `npm run test:integration` | Both live suites |

CI runs the unit tests on Node.js 22, 24 and 26, the live public integration
suite, and a packed-installation smoke test.

> **Note:** `npm run test:integration:authenticated` and
> `npm run test:integration` run tests against the live exchange account.

The live-account REST tests call:

- `getAccountsInfo()`
- `getAccountsBalances()` for all accounts and one account
- `getAccountsActivity()`
- `getAccountsTransferRecords()`
- `getFeeInfo()`
- `getDepositAddresses()`
- `getMarginAccountInfo()`
- `getMarginBorrowStatus()`
- `getMarginMaxSize()`

The live-account WebSocket test calls `newAuthenticatedWebSocket()`, then
authenticates, subscribes to the `balances` channel, receives a pong, and
closes the connection.

Integration tests require internet access. The public suite requires no
credentials. The authenticated suite requires `apiKey` and `apiSecret` in the
environment using a read-only API key. Both commands that include the
authenticated suite fail if either variable is missing. Use `npm test` for
offline runs because bare `node --test` also discovers live tests.
