# Validation and release boundaries

Validation date: December 1, 2026. Release: `0.2.0`, live-capable with member activation; development tests remain simulation/mocked HTTP only. Automated tests use fixture credentials only. The owner separately authorized GET-only checks with their own Tradier key; the key is stored in ignored private local storage and is never included in the repository. No production order previews, real orders, webhook registration changes, or cloud deployments were performed. Public official documentation and an owner-authorized working execution reference were reviewed; fake credentials exist only in labeled tests.

## Executed checks

| Check | Result |
|---|---|
| Strict TypeScript | Passed |
| Source hygiene | Passed |
| Deterministic tests | 67 passed, including live adapters against mocked HTTP |
| Local integration tests | 2 passed: workerd/SQLite and real CLI/server |
| Worker + CLI bundle | Passed |
| Wrangler deployment dry run | Passed; no upload/deployment |
| Secret/private-path scan | Passed |
| npm dependency audit | Zero known vulnerabilities at build time after patched dependency overrides |
| Signed end-to-end simulation demo | Passed; 8/8 bases allocated 4/4; duplicate after restart acknowledged; unauthorized control returned 401 |
| Resource scenario | Fresh SQLite: 100 notifications, 192 tasks, 4 feed fetches, approximately 12,029 application row reads and 1,003 writes; both orders canceled at deadline |
| Authorized Tradier GET-only checks | Account access, balance fields, empty positions/orders, calendar, SPXW/RUTW listed contracts and recent quote fields passed; no trading mutations |

Commands to reproduce:

```sh
npm ci
npm run validate
npm run test:runtime
npm run deploy:check
npm run resource-check
npm run demo
npm audit --audit-level=high
```

The resource numbers describe an application-level model, not measured Cloudflare billing or cloud CPU. See [deployment constraints](deployment.md). Node's SQLite module may emit an experimental-feature notice. The workerd test may log an overdue-alarm rescheduling warning while racing receipt writes and restart; the test asserts durable work still executes.

## Covered failure scenarios

- Every allocation example, both SKIP, zero/negative/fractional quantities, provider action/version/date/symbol validation, unknown levels, ordered strikes, exact four equal-quantity PM legs.
- Missing/stale/mismatched counterpart, bounded delayed arrival, deadline and expiration-day rejection, Friday/Monday and holiday gaps, DST and early-close fixture sessions.
- API denial/error/non-200, timeout, malformed payload, future response clock, durable fetch throttling and Retry-After. No cached trading fallback.
- Authenticated API-description checking, altered endpoint/version rejection, shared description/snapshot rate limit, discarded remote instructions, and Level 3/4 compatibility while preserving authoritative SKIP.
- Raw-body HMAC, timestamp, wrong signature, ID mismatch, oversize payload, challenge/test behavior, duplicate storms, body changes under an existing ID and unauthorized control writes/reads.
- Baseline consumption, changed event IDs, transactional config revisions, settings changes mid-plan, frozen quantities after denial, combined buying power and no reallocation.
- Concurrent coordinator processing, broker/account switch without replay, persistent restart, crash before/after submission, missing acknowledgement ID, response loss, eventual history visibility and unresolved ambiguity.
- Partial fills, replacement remaining quantity, native-replacement simulation, persisted replacement lineage, lost replacement response, cancellation/fill race, floor enforcement, deadline cancellation, pause and zero-quantity semantics. Incomplete fill details stay UNKNOWN.
- Tradier account normalization, explicit account selection, invalid token, quota/error sanitization, environment mismatch and market-only preview encoding.
- tastytrade concurrent/expiring token refresh, one read retry after 401, Bearer/User-Agent headers, personal account connection and paginated date-bounded history.
- SQLite task rollback, independent deadlines and actual workerd transactions, receipt/alarm persistence and restart deduplication.

## Live implementation and remaining external validation

The real routing paths are implemented and selected by LIVE configuration. Member activation, immutable dispatch gating, real calendar/chain/quote normalization, market submission, native PUT replacement, cancellation, encrypted refresh rotation, and encrypted ledger backup/restore are available. New installations remain paused with live execution disabled until activation.

The development tests cover authenticated activation and stale proposals, real wire formats, unknown POST/PUT results, restart without resubmission, replacement parent IDs, SPX/RUT floors, partial fills, cancellation while paused, delayed terminal evidence, missing fill prices, credential changes, calendar/DST/early-close normalization, encrypted restore with preserved guards, and post-expiration position absence checks. All broker/provider traffic in those tests is intercepted by deterministic fixtures.

These installation-specific checks still require the member's own authorized environment:

1. Valid provider access, actual signed callback delivery and an authorized baseline fetch. No real alert-provider API key was used during development.
2. Actual broker permissions, listed PM contracts, real-time quote entitlement, preview fees/margin and acceptance of the intended session. Mocks do not prove these; prepare-live checks them against the selected account. No real broker order or sandbox order was sent in this build.
3. Actual hosted deployment, network reachability, alarms, operational monitoring, resource/CPU/subrequest limits and a stopped-instance restore drill. Local workerd and deployment dry runs do not prove cloud reliability.
4. The member's reviewed quantities, timing, pricing, risk and explicit live activation. The software cannot select those trading decisions for them.

There is no automatic early exit or settlement-cash/P&L calculation. After expiration, two broker position-absence reads release a filled reserve; the code never assumes settlement from the clock alone. Tradier's current-session list cannot prove a missing prior-day submission never happened. Such uncertain orders remain blocked for broker-assisted review, never automatically retried. tastytrade partial fills stop repricing; there is no cancel-and-new fallback.

The owner selected the MIT License. Repository publication and CI results are separate from broker/cloud deployment readiness.

The market simulation's full-wing reserve is an estimate, not a guaranteed market execution loss cap. Unknown market fill prices remain unknown. Tests assert behavior under supplied synthetic evidence, not real profitability, availability or absence of all failure modes.

## Public instructions API — December 2, 2026

The separate Next.js publisher exports an instructions homepage and static, read-only instructions, schemas and a complete versioned installation bundle. The existing trading runtime is unchanged. Members do not need Git or GitHub for installation. The publisher does not configure accounts, receive alert callbacks, store member settings or execute trades.

Local verification covers six publisher tests: published checksums and source consistency; read-only API boundaries; tampered and unsafe bundle rejection; empty-folder installation and overwrite/symlink rejection; HTTPS origin/hash/release checks; and exported instructional HTML/JSON routing through a local preview server. A fresh extracted bundle, outside the source repository with no Git metadata, also passes locked dependency installation, the deterministic and runtime integration tests, the build, secret scan and synthetic demo. This catches missing installation files that source-checkout tests cannot detect. No real broker orders or new provider connections are involved.

Reproduce the publisher checks from the maintainer repository:

```sh
npm ci --prefix apps/agent-site
NEXT_TELEMETRY_DISABLED=1 npm run site:build
npm run site:test
npm --prefix apps/agent-site run test:installation
npm audit --prefix apps/agent-site --audit-level=high
```

Amplify build configuration and static output are prepared; no Amplify deployment or public HTTPS installation has been verified. Local preview routing does not prove AWS headers, MIME types, redirects or missing-path behavior. Follow docs/amplify-site.md for deployment and post-deployment checks. Broker distribution/authorization requirements in docs/brokers.md remain external prerequisites; software tests do not establish those permissions.

## Instructions homepage and internal model — December 6, 2026

The public homepage now contains a setup guide, source links, independence/responsibility statements and explicit readiness limits. Publisher tests check those links and reject model API routes as well as trading endpoints. Members without repository access can still obtain the verified source bundle. The bundle includes the separate model's source, assets and deployment template; it excludes the publisher app, private state and built artifacts.

The new model tests cover concurrent shared reservations across multiple strategies/events, deterministic priority, strict simulation-only schemas, revision conflicts, restart-persistent receipts/source guards, replay conflicts, consumed paused events, option multipliers/expiry, stale input, HMAC body/timestamp verification, origin checks, authenticated cookies, session expiration/rotation/logout and denied live commands. A separate workerd integration test verifies SQLite transactions and persistence across an actual runtime restart. Existing live-engine tests remain in place and use mocked HTTP only.

The model assumes synthetic prices and immediate full fills. It does not test real broker liquidity, fees, calendars, partial fills, order replacement or cancellation. It is buy-only stock/ETF/long-option practice, not evidence of additional live instrument support. No central member service, cloud deployment, live order or new broker connection was created by this work.

Use `npm run validate`, `npm run test:runtime`, `npm run deploy:check`, `npm run lab:deploy:check`, the publisher checks above, and `npm run demo`. Run `npm run lab:dev` for the separate local interface. Review it on mobile and desktop, including saved rules and Activity; do not interpret a synthetic receipt as a real fill. Local checks do not establish Cloudflare Free capacity or production hosting behavior.

## Agent hosting instructions — December 6, 2026

The instructions API and agent discovery file link directly to the same pinned Cloudflare walkthrough shipped in the verified bundle. Publisher checks cover that discovery chain and the required API-plus-signed-webhook contract. The guide distinguishes agent-executed technical work from owner authentication, private credential entry and approvals. Wrangler's installed help/source confirms browser/device login and first-time workers.dev onboarding. Local deployment-plan and dry-run checks do not prove a fresh-account signup, actual hosting, signed provider delivery or live trading readiness. No new Cloudflare deployment or real broker calls were made for this documentation review.

## Neutral provider configuration — December 7, 2026

Release 0.3 removes organization/provider branding from current source, filenames, docs and generated artifacts. The runtime requires the member-supplied `TRADE_ALERT_API_ORIGIN` and key, validates the HTTPS origin and uses fixed contract paths without redirects. Changing the origin revokes activation and baseline/test evidence while preserving all trade guards. Mocked tests cover invalid destination rejection before credential transmission, origin-specific requests and activation revocation.

Configuration/storage revision 2 blocks older configurations and guard namespaces at startup and restore without changing the old ledger. There is no tested legacy migration or live-account certification. This release is for new installations only until an explicit migration is implemented and verified. Git history is outside the current-source cleanup and still records previous revisions.

## December 9, 2026 — optional phone agent connection

Added member-runtime MCP/HTTP tools with OAuth authorization-code + S256 PKCE, exact resource/callback validation, scoped tokens, refresh rotation/revocation and private owner approval pages. The connection is disabled until configured. No public-publisher write endpoint or central member service was added. No development test placed a real order or connected an actual member agent account.

Coverage includes missing authentication, rejected origins/callbacks, wrong verifier/redirect, single-use authorization codes, read-only scope enforcement, expiry and key rotation, refresh replay/family revocation, MCP discovery/notifications, unknown tools/arguments, non-mutating proposals, private reviews, stale revisions, atomic duplicate approval, failed live preflight and backup exclusion. A workerd/SQLite test connects a synthetic OAuth client, restarts the Durable Object, then races approval requests and verifies exactly one configuration update with trading still disabled. CLI integration verifies owner-key file permissions, private secret upload and secret-free output.

Validation commands for this addition: `npm run validate`, `npm run test:runtime`, `npm run deploy:check`, `npm run site:build`, and `npm run site:test`. The runtime-test callback uses manual redirect handling so synthetic OAuth codes never leave the test process. The connection's OpenAPI and MCP interfaces are tested locally, not certified by any agent provider.

**Still required before member readiness:** actual member-owned HTTPS deployment; complete OAuth linking and tool discovery in each intended ChatGPT/Claude/other client; verification on the intended phone app or mobile browser; callback/permission availability on that member's plan; broker/provider integration and explicit live activation through the existing gates. Native ChatGPT mobile custom-MCP support is not assumed from web-only documentation. Technical account/credential changes and upgrades are not remote agent tools. This extension does not change the strategy support or broker-validation limits above.
