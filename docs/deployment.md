# Personal Cloudflare deployment

No cloud resources were created or changed during this build. `wrangler.jsonc` describes the live-capable Worker and one SQLite-backed Durable Object. The tracked template leaves public routing disabled. `deployment-plan` creates your own private deployment configuration with a personal workers.dev HTTPS endpoint. New remote installations start in LIVE production mode, paused with execution disabled until the member confirms the verified settings and explicitly enables live trading.

## Capabilities checked against official docs

Reviewed December 1, 2026. [Cloudflare pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) permits SQLite Durable Objects on Workers Free. Free daily limits include 100,000 Durable Object requests, 13,000 GB-seconds, 5 million rows read, 100,000 rows written and 5 GB total storage. Exceeding free quotas causes failures, not dependable continued operation.

[Workers limits](https://developers.cloudflare.com/workers/platform/limits/) separately list 100,000 free requests/day, 10 ms CPU per HTTP invocation, 128 MB memory and 50 subrequests per invocation. Other applications share account quotas. Recheck current limits and your account before choosing hosting.

[Durable Object alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) allow one scheduled alarm per object, with at-least-once delivery and bounded automatic retry. This implementation maintains a persistent queue and points the alarm to the earliest task. It does not depend on an open chat. An alarm is not a hard real-time guarantee: five-second ladder steps and deadline cancellations can be delayed by hosting or broker availability.

## Local validation

```sh
npm run build
npm run test:runtime
npm run deploy:check
npm run resource-check
```

`deploy:check` bundles and validates without publishing. The runtime test launches workerd on local loopback interfaces, with temporary SQLite persistence and fixture secrets. Local tests are not proof of cloud egress, platform CPU or brokerage acceptance.

The resource script models 100 authenticated notifications, coalesced feed work, two 4-contract market orders, 15-second reconciliation and a 25-minute cancellation window. It counts application storage operations, includes earliest-task scans and prints a reference quota comparison. Cloudflare row accounting, index writes, network latency, storage overhead, unrelated traffic and attacks can increase costs. Measure actual cloud usage before relying on this estimate.

Permanent alert history retains incoming trade-alert notifications and distinct observed full feed versions, including SKIP, without automatic expiry. The working receipt cache keeps completed receipts for seven days and has a 10,000-receipt admission cap; cache cleanup does not delete permanent history or trade guards. History has indexed paginated reads and is excluded from ordinary status row scans. Its storage and per-event writes grow with actual use. Receipt and queue scans still scale with working state. Earlier row estimates exclude the new history writes and indexes; measure the mature workload against the member's quotas. Put ingress rate controls and monitored quotas in place before a hosted integration. Authentication alone does not prevent public request costs. See [history and backup limits](operations.md#permanent-alert-history).

## Member-owned hosted setup, when separately authorized

1. Create your own Cloudflare account and complete signup/2FA yourself. Confirm free-plan eligibility and capacity; do not enroll in a paid plan automatically.
2. Choose your own stable hostname and Worker route. Preserve the Durable Object namespace on upgrades. No AWS account is required.
3. Run the dry run first. Install `CONTROL_TOKEN`, `TRADE_ALERT_API_ORIGIN`, `TRADE_ALERT_API_KEY`, `WEBHOOK_SIGNING_SECRET`, and `WEBHOOK_ID` through Cloudflare's secret interface. `wrangler secret put NAME` prompts privately; never append the value to a command. A local `.local/secrets.json` file is not automatically uploaded. LIVE also needs your selected broker credentials. The CLI `upload-secrets --confirm` transfers the selected values through private stdin; it prints only secret names. It requires the reviewed `.local/worker.json` configuration and your authenticated Wrangler session.
4. Deploy only after explicitly reviewing the concrete bundle/configuration and authorizing deployment. Establish HTTPS on port 443, then follow the callback verification and baseline process in the setup guide.
5. Verify actual resource use, alarm behavior, backup/restore, secret rotation, egress, provider delivery and API authorization. Recheck current quotas. If reliable operation cannot fit the selected plan, keep deployment/live operation blocked and present the measured constraints.

The Worker obtains LIVE calendars and broker evidence from the selected production connection. Each alarm processes one durable task to limit work per invocation. Native replacement recovery can require multiple broker reads; monitor request/CPU limits with your actual order history. Never assume a free plan guarantees the required timing or capacity. If measurements exceed the selected plan, pause and review capacity with the member. Do not enable a paid plan automatically.

## Prepared deployment commands

From the project folder, after the member chooses a unique Worker name:

```sh
npm run cli -- deployment-plan YOUR_WORKER_NAME
npx wrangler deploy --config .local/worker.json --dry-run
```

The plan does not deploy or change an account. It creates one private configuration file, refuses to overwrite an existing plan, and includes no credentials. Review its name, route and namespace. Authenticate Wrangler to the member's intended Cloudflare account and confirm that account before deployment. Only after the member approves the concrete plan:

```sh
npx wrangler deploy --config .local/worker.json
npm run cli -- upload-secrets --confirm
```

Use the returned HTTPS origin as `UTA_URL` and follow [live-setup.md](live-setup.md) for callback registration, the second secret upload, signed verification/test, baseline and activation. Uploads may restart the Worker; changed credentials automatically revoke activation. Keep the same Worker/namespace on ordinary upgrades.

Before live activation, verify the deployed HTTPS health/control endpoint, a real signed provider test, broker account access and encrypted backup retrieval. Order previews run only when evaluating an actual entry. Test restore into an empty replacement using the same private control token while the old installation is stopped; do not run two copies of one trading ledger. Observe alarms, CPU/subrequest quotas and network latency in the member's actual Cloudflare account. Local workerd tests and dry runs are development evidence, not hosted operational proof.
