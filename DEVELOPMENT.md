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

| Suite | Spot | Futures V3 | Both products |
| --- | --- | --- | --- |
| Public | `npm run test:integration:spot:public` | `npm run test:integration:futures:public` | `npm run test:integration:public` |
| HMAC-SHA256 | `npm run test:integration:spot:authenticated` | `npm run test:integration:futures:authenticated` | `npm run test:integration:authenticated` |
| Ed25519 | `npm run test:integration:spot:ed25519` | `npm run test:integration:futures:ed25519` | `npm run test:integration:ed25519` |

`npm run test:integration:spot` runs all Spot integration tests. It requires HMAC credentials and also runs the Ed25519 suite when credentials are configured.

`npm run test:integration:futures` runs all Futures V3 integration tests. It requires both HMAC and Ed25519 credentials with read access to Futures.

Spot suites live in `test/integration/spot/` and Futures V3 suites in `test/integration/futures/`. Use `npm test` for offline unit testing, since running `node --test` directly also discovers both live suites.

The public suites verify market data, WebSocket subscription, heartbeat and connection closure. The authenticated suites also verify private REST queries, WebSocket authentication and private subscriptions.

### Credentials

Public tests require no credentials. The combined authentication commands use one credential set with read access to both Spot and Futures. If you use separate credentials, set the same environment variables to the matching values before running each product-specific command.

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

The Spot Ed25519 tests skip when both variables are unset and fail when credentials are incomplete. Both the Futures-only and combined Ed25519 commands require the two variables to be non-empty.

## Continuous integration

GitHub Actions runs:

- Offline unit tests on Node.js 22, 24 and 26.
- Packed-installation smoke tests on Node.js 22, verifying both named exports and the existing default export.

Live exchange integration tests are excluded from CI because Poloniex returns HTTP 403 responses to requests from GitHub-hosted runners. Run them locally from a network accepted by the exchange.
