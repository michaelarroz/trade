# Cloudflare target and deployment gate

No cloud resources were created or changed during this build. `wrangler.jsonc` describes a simulation-only Worker and one SQLite-backed Durable Object named for a personal installation. `workers_dev` is disabled; no public route is selected. Do not deploy this as a live trading system.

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

Retention is seven days for completed receipts, a hard 10,000-receipt admission cap, and durable trade guards without automatic deletion. Receipt and queue scans scale with retained state. The row estimate for a fresh database understates a mature installation: 100 receipts/day with seven-day retention can add about 70,000 receipt-row visits/day; a large authenticated storm can exhaust quota. Put ingress rate controls and monitored quotas in place before a hosted integration. Authentication alone does not prevent public request costs.

## Member-owned hosted setup, when separately authorized

1. Create your own Cloudflare account and complete signup/2FA yourself. Confirm free-plan eligibility and capacity; do not enroll in a paid plan automatically.
2. Choose your own stable hostname and Worker route. Preserve the Durable Object namespace on upgrades. No AWS account is required.
3. Run the dry run first. Install `CONTROL_TOKEN`, `TRADE_ALERT_API_KEY`, `WEBHOOK_SIGNING_SECRET`, and `WEBHOOK_ID` through Cloudflare's secret interface. `wrangler secret put NAME` prompts privately; never append the value to a command. A local `.local/secrets.json` file is not automatically uploaded. No broker secrets are required by this simulation Worker.
4. Deploy only after explicitly reviewing the concrete bundle/configuration and authorizing deployment. Establish HTTPS on port 443, then follow the callback verification and baseline process in the setup guide.
5. Verify actual resource use, alarm behavior, backup/restore, secret rotation, egress, provider delivery and API authorization. Recheck current quotas. If reliable operation cannot fit the selected plan, keep deployment/live operation blocked and present the measured constraints.

The Worker intentionally has no approved calendar or real broker execution adapter. It can receive and verify notifications, store baselines, expose authenticated status and demonstrate durable processing, but cannot clear live readiness. Future live integration must verify actual exact-contract hours, quotes, account permissions and broker compatibility. No perpetual-free-cost claim is made.
