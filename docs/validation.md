# Validation and release boundaries

Validation date: December 1, 2026. Release: `0.1.0`, simulation only. No real API keys, customer data, authenticated broker calls, production order previews, real orders, webhook registration changes, or cloud deployments were used for this build. Public official documentation was reviewed; fake credentials exist only in labeled tests.

## Executed checks

| Check | Result |
|---|---|
| Strict TypeScript | Passed |
| Source hygiene | Passed |
| Deterministic tests | 52 passed |
| Local integration tests | 2 passed: workerd/SQLite and real CLI/server |
| Worker + CLI bundle | Passed |
| Wrangler deployment dry run | Passed; no upload/deployment |
| Secret/private-path scan | Passed |
| npm dependency audit | Zero known vulnerabilities at build time after patched dependency overrides |
| Signed end-to-end simulation demo | Passed; 8/8 bases allocated 4/4; duplicate after restart acknowledged; unauthorized control returned 401 |
| Resource scenario | Fresh SQLite: 100 notifications, 192 tasks, 4 feed fetches, approximately 12,017 application row reads and 812 writes; both orders canceled at deadline |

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

## Not proven and not enabled

This is a buildable simulation foundation, **not live-trading readiness certification**. These remaining tasks must be completed and documented for a later live release:

1. Real selected-account permissions, balances/positions/orders normalization, exact broker-listed PM instruments, quote entitlement/freshness and current tick/hours support. No fabricated symbol or cash-close assumption is acceptable.
2. Actual Tradier multileg preview and tastytrade dry-run schema/fees/margin validation using the member's explicitly authorized credentials. Documentation and mocks do not prove account eligibility or sandbox availability for SPXW/RUTW.
3. Live mutation adapters, broker-specific pending status/late-fill normalization and native replacement/cancel confirmation, full historical search across session boundaries, durable OAuth refresh storage/rotation and account-specific retry behavior. Mutations are compiled out. No broker sandbox order was sent either.
4. Approved market calendar coverage, precise entry/cancellation windows, supported provider level range and each member's pricing/quantity/risk choices. Services ship an empty calendar; synthetic fixture sessions are not a production calendar.
5. A signed **real provider** test delivery and authorized baseline fetch. Current cryptographic tests are local. No membership or callback was changed.
6. Cloud deployment, ingress limits, actual quota/CPU/latency observation, broker/provider egress compatibility, operational monitoring and complete cloud backup/restore/migration drills. Dry-run and local workerd success cannot establish these.
7. Position/settlement lifecycle tracking with broker evidence. No automatic exits are specified or implemented. Filled simulation reserves stay conservative until that capability exists.
The owner selected the MIT License. Repository publication and CI results are separate from broker/cloud deployment readiness.

The market simulation's full-wing reserve is an estimate, not a guaranteed market execution loss cap. Unknown market fill prices remain unknown. Tests assert behavior under supplied synthetic evidence, not real profitability, availability or absence of all failure modes.
