# Development

Requires Node.js 22.13.0 or later and npm. No build step is required.

Install dependencies and run the offline unit tests from the repository root:

```sh
npm ci
npm test
```

Tests use the native Node.js test runner and strict assertions.

## Integration tests

Integration tests require internet access and connect directly to Poloniex. **All live tests are read-only:** no orders are placed, modified or cancelled, and no transfers, withdrawals or position changes are performed.

### Test commands

| Suite | Spot | Futures V3 |
| --- | --- | --- |
| Public | `npm run test:integration:public` | `npm run test:integration:futures:public` |
| HMAC-SHA256 | `npm run test:integration:authenticated` | `npm run test:integration:futures:authenticated` |
| Ed25519 | `npm run test:integration:ed25519` | `npm run test:integration:futures:ed25519` |

`npm run test:integration` runs all Spot integration tests (HMAC credentials required; Ed25519 credentials optional). Use the dedicated commands for Futures.

Use `npm test` for offline testing. Running `node --test` directly can also discover Spot integration tests.

The public suites verify market data, WebSocket subscription, heartbeat and connection closure. The authenticated suites also verify private REST queries, WebSocket authentication and private subscriptions.

### Credentials

Public tests require no credentials. Use the same environment variable names for both products; the API key must have read access to the product being tested. If you use separate credentials for Spot and Futures, update the variables before running the relevant suite.

#### HMAC credentials

The authenticated HMAC suites read `apiKey` and `apiSecret` from the environment. Both must be non-empty.

In Bash, enter the credentials interactively to keep their values out of shell history:

```bash
read -r -p 'API key: ' apiKey
read -r -s -p 'API secret: ' apiSecret
printf '\n'
export apiKey apiSecret
```

Run the desired authenticated command from the table in the same shell.

#### Ed25519 credentials

Follow [ED25519.md](ED25519.md) to generate and register the key. Set and export both variables:

| Variable | Description |
| --- | --- |
| `POLONIEX_ED25519_API_KEY` | Read-only Ed25519 API key identifier |
| `POLONIEX_ED25519_KEY_FILE` | Path to the matching PKCS#8 PEM private key, outside the repository |

Run the desired Ed25519 command in the same shell.

The Spot Ed25519 tests skip when both variables are unset and fail when credentials are incomplete. The dedicated Futures Ed25519 suite requires both variables, and fails if they are missing or blank.

## Continuous integration

GitHub Actions runs:

- Offline unit tests on Node.js 22, 24 and 26.
- Packed-installation smoke tests on Node.js 22, verifying both named exports and the existing default export.

Live exchange integration tests are excluded from CI because Poloniex returns HTTP 403 responses to requests from GitHub-hosted runners. Run them locally from a network accepted by the exchange.
