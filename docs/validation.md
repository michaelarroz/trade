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

At that stage, Amplify build configuration and static output were prepared, but no Amplify deployment or public HTTPS installation had been verified. See the December 11 acceptance results below for later checks. Local preview routing does not prove AWS headers, MIME types, redirects or missing-path behavior. Follow docs/amplify-site.md for deployment and post-deployment checks. Broker distribution/authorization requirements in docs/brokers.md remain external prerequisites; software tests do not establish those permissions.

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

## December 11, 2026 — published installation and independent MCP client

The isolated MCP setup path supports `upload-secrets --agent-test --confirm` for a new, separately approved test Worker. CLI tests verify private stdin, secret-free output, rejection of missing confirmation, live/nonempty drafts and any local trading credentials. Only the control token and optional agent settings may be uploaded. This path does not sanitize an existing remote Worker; an unused name and separate namespace remain deployment-review requirements.

Downloaded a pinned release from the deployed instructions website, verified its installer and source bundle, extracted to an isolated temporary folder, and passed locked dependency installation, validation, runtime integration, simulation and deployment dry-run checks. The synthetic demo made zero broker calls. The published standalone license URL redirected to a directory and returned 404; its bytes inside the installation bundle matched LICENSE. The publisher now emits standalone `LICENSE.txt` links while preserving the installed LICENSE filename. This correction requires publishing and rechecking the deployed site before it is considered fixed in production.

The publisher's read-only `verify:deployment` command checks every pinned resource, hashes, guide links, bundle paths and absent runtime endpoints. A regression test covers a hosting redirect despite the exported file existing. The setup prompt now checks actual agent tools before installation and explicitly limits dry runs; a prompt does not grant terminal or deployment capabilities.

The official MCP TypeScript client is a pinned development-only dependency. Its acceptance test exercises OAuth discovery and dynamic registration, synthetic consent with PKCE and issuer validation, protocol negotiation, tool discovery, read-only scope denial, management reauthorization, non-mutating proposals, refresh rotation, pause and disconnect against the local Worker and SQLite. All HTTP is restricted to the synthetic test origin. This is independent client compatibility evidence, not a completed ChatGPT or Claude hosted/phone connection, broker validation, or permission to activate live trading.

A fresh ChatGPT Work web conversation was also given the public URL and a dry-run-only setup prompt. The session reported successful HTTPS discovery, checksum verification, isolated extraction, dependency installation, 85 unit tests, four runtime integration tests and the synthetic demo for the previously published release. It initialized a paused simulation installation with no member credentials and reported no broker or hosting connection. It explicitly reported that secure private credential entry was unavailable and that its temporary execution folder was not a persistent installation on the member's computer. This demonstrates the offline setup path in that particular session; it does not establish other plans' capabilities, real hosting, phone access or an authenticated ChatGPT MCP connection. The member prompt requires checking the tools actually available in each new session.

## December 11, 2026 — separate hosted connection test

With explicit owner approval, deployed a new isolated Worker and SQLite Durable Object to a new Cloudflare account verified on Workers Free. The owner completed signup, verification and Wrangler authorization; the agent handled installation, deployment and private secret upload with an isolated Wrangler profile. No paid enrollment, provider credentials, broker credentials or orders were involved. HTTPS health returned 200, authenticated status confirmed paused simulation with no account/quantities/orders, and unauthenticated control returned 401. Public OAuth discovery succeeded after the three agent settings were uploaded.

The pinned Wrangler automatically registered the package-derived workers.dev subdomain when it detected an AI agent, instead of prompting for the reviewed name. The new test account's sole-Worker hostname was corrected to the approved name; the guide now requires explicit approved-subdomain registration before deployment and reuse of existing account subdomains. A Python HTTP client received a platform 403 while the Node client and actual ChatGPT discovery succeeded, so generic reachability cannot be assumed across clients.

ChatGPT's actual custom-server form discovered the hosted OAuth endpoints, resource and scopes and selected Dynamic Client Registration. The exact callback was obtained from its UI before allowlisting. Completed OAuth linking, tool invocation and intended-phone acceptance remain pending; discovery alone is not a working connection.

During actual ChatGPT creation, its form first showed a callback-specific URI before OAuth discovery succeeded, then switched to the stable callback after recognizing issuer identification. The initial allowlist consequently rejected registration and ChatGPT displayed a generic settings error. Reopened its callback field after discovery, confirmed the changed exact URI, and corrected the private test configuration without changing authentication or scopes. The mobile setup guide now requires this post-discovery verification before creation.

After the exact callback correction, ChatGPT successfully created the personal test plugin and opened the member runtime’s consent page with S256 PKCE, exact resource binding and read/manage scopes. The owner-key entry and consent were handed to the owner without the setup agent reading or entering the key. Completed consent, tool invocation and phone acceptance remain to be verified.

## December 11, 2026 — browser owner-sign-in repair

The first real browser owner-form submission returned `ORIGIN_NOT_ALLOWED`. The HTML response used `Referrer-Policy: no-referrer`, which makes native browser form POSTs send `Origin: null`; the test HTTP clients had explicitly supplied the correct origin and missed this browser behavior. Reproduced both policies using a synthetic local form in Chrome: the old header sent a null origin, while `strict-origin` preserved the origin and sent no path/query in the referrer.

HTML consent/review pages now use `strict-origin`; JSON and OAuth redirect responses retain `no-referrer`. Regression checks cover consent/review headers, rejection of null/foreign/missing origins, successful same-origin synthetic consent, and no-referrer on the authorization redirect. Exact origin, cookie/nonce, owner-key and PKCE checks are unchanged. This is a browser form compatibility correction, not a completed member consent or phone acceptance test. See [MDN’s documented effect on the Origin header](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy#effect_on_the_origin_header).

A later real owner submission reached the form handler but returned its generic request-failure page; the previous response did not expose enough information to distinguish session mismatch, expiry or another validation failure. Added secret-free application codes and specific browser-session/expiry instructions to error pages. Authorization failures no longer suggest checking a broker for an action the sign-in page cannot perform. Unit regression covers missing browser cookies, expired records, non-disclosure of submitted keys/nonces and unchanged trading configuration. A local Chrome fixture also submitted the actual owner form successfully with a synthetic key and real browser cookies, using a loopback adapter with no external callback. This does not prove the still-pending real owner's hosted sign-in succeeded.

## December 11, 2026 — complete browser OAuth redirect repair

Reproduced the remaining real-user failure with a synthetic Chrome flow that included the return navigation: successful owner authorization produced a cross-origin 303, but the consent document’s `form-action 'self'` policy prevented Chrome from navigating. A second submit consumed an already-used consent and displayed the expired/used error. The earlier synthetic browser check had replaced the 303 with a local success page and therefore did not cover this failure.

For native browser HTML submissions, authorization now completes its same-origin POST with a no-store/no-referrer HTML document and navigates via meta refresh (with a normal-link fallback) to the exact already-validated OAuth callback. Scripts remain disabled and `form-action 'self'` is unchanged. Non-HTML clients retain the 303 response. No owner key appears in the return page; code, state, issuer, PKCE and one-time use checks remain enforced. Unit and actual workerd/SQLite integration checks cover this path and the subsequent token exchange.

A two-origin loopback browser fixture then completed the actual form, cross-origin callback, PKCE token exchange and authenticated MCP status call with synthetic credentials. Its adapter rewrote only the known synthetic origins to local HTTP endpoints; no production origin policy or real credentials were used, and no callback went to an external service. This is full synthetic browser-flow evidence, not yet a successful hosted ChatGPT owner connection or phone acceptance. [MDN documents Chrome’s form-action redirect behavior](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action).

## December 11, 2026 — real ChatGPT web acceptance passed

After the owner privately authorized the repaired flow, ChatGPT completed OAuth and installed the personal test connection. In a new ChatGPT Work web conversation, the actual plugin called `tradebot_status` and `tradebot_working_orders`: paused simulation, live disabled, no selected account, zero quantities and no recorded orders. A second acceptance request called pause, read status, proposed the exact unchanged strategy settings, checked the proposal and reread status. The pause advanced the configuration revision from 1 to 2; the subsequent proposal stayed PENDING with applied=false and left the full configuration at revision 2. The owner review was not approved. ChatGPT’s tool activity was inspected alongside its returned report.

This is actual hosted ChatGPT web OAuth/tool evidence, beyond local protocol tests. No real broker or provider was connected, no order was sent, and live trading stayed disabled. Actual phone use, private review on that phone, Claude compatibility, broker/provider integration and production operational checks remain outstanding. These fixes must also be published to the public member bundle before new API installations receive them.

The installation owner subsequently confirmed that the requested status/pause check worked in the ChatGPT phone app. Recorded this as owner-reported phone acceptance, separately from the directly observed desktop web tool calls. The shared desktop conversation did not show a new phone message when refreshed, and the administrative status remained at revision 2, so no additional phone-specific tool invocation was independently established. The runtime was independently checked as paused simulation, live disabled, no account and no orders. Phone-side private proposal review, other accounts/plans/devices, and Claude remain unverified.

## December 11, 2026 — provider handoff and unregistered webhook compatibility

Owner-authorized read-only checks subsequently validated the selected production broker account's profile/balance access, the member-configured provider's authenticated version-1 description and a current alert snapshot. These checks do not establish options permissions, order previews, fills or live readiness. Credentials remain private and were not uploaded to the hosted test runtime. No webhook was registered and no order was submitted.

The provider's unregistered status response is `{"webhook":null}`. The CLI now normalizes that exact envelope to an unregistered status while rejecting unknown nested envelopes, contradictory absence fields and malformed status responses even when replacement is requested. A mocked CLI integration test covers successful first registration, private signing-secret storage, existing-callback replacement approval and zero mutation requests after unsupported status responses. Local validation and that focused integration test passed. Existing registered nested-envelope formats remain unverified and unsupported.

The provider handoff guide supplies a neutral dashboard copy/paste template with private key entry, continuation of an existing setup, both required connections and explicit member approvals. The provider may support polling for other clients, but this runtime still requires a verified signed webhook before live activation. Verification expiry is distinct from signing-secret lifetime. Publishing the revised member bundle, hosted credential transition, signed delivery and live preflight remain separate unfinished steps.

## December 11, 2026 — one-paste private connection window

The owner requested one private paste containing the key and URLs instead of separate credential instructions. `provider-import` now opens an ephemeral loopback-only window from the local setup CLI. It accepts the strict versioned connection block documented in provider-handoff.md, validates fixed same-origin endpoint paths, and stores only the origin/key in the existing private secret file. It preserves account/risk settings, refuses a different existing provider credential, and never uploads, registers a webhook or activates trading. The public publisher and hosted MCP runtime do not expose this importer.

Synthetic checks cover unknown fields, unsupported strategy/origin/endpoint data, cross-origin POSTs, invalid browser session/CSRF values, Host-header rebinding, oversized input, expiry, concurrent submission, no secret echo, actual CLI private file storage and unchanged configuration. One initial Host-header test used Fetch, which rewrote the hostile header; the test was corrected to use raw HTTP and then passed. A real Chrome form submission with a synthetic block also completed successfully, with no real credential storage. Desktop and narrow-window layouts were inspected. This is not a remotely accessible phone onboarding page: the browser and setup CLI must run on the same computer. The agent must not inspect or screenshot a member-populated form.
