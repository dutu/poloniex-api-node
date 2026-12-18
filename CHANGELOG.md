# poloniex-api-node Changelog

**poloniex-api-node** module adheres to [Semantic Versioning](http://semver.org/).

## v4.0.0 (unreleased)

**Breaking change** — Official CommonJS support has been removed. The package now ships native ESM only. Use `import Poloniex from 'poloniex-api-node'`.

**Breaking change** — Removed REST rate-limit management, including `apiCallRates`, `apiCallRateLimits` and rate queries. Applications must manage their own request frequency. [Remove calls used only to query rates](README.md#rate-limits). Removing just `getApiCallRateInfo` would execute the request. A truthy value now causes a local rejection before signing or sending.

**Fix** — Authenticated GET requests now transmit the same sorted, URI-encoded query string that is signed (axios previously encoded spaces as `+` and left `,` unescaped), and DELETE/POST/PUT requests without parameters no longer send an empty `{}` body. Signed payloads are unchanged.

## Earlier releases

Changes for v3 are maintained under [GitHub releases](https://github.com/dutu/poloniex-api-node/releases).

For changes prior version 3.0.0 check the [CHANGELOG for legacy API](https://github.com/dutu/poloniex-api-node/blob/legacy_API/CHANGELOG.md). 
