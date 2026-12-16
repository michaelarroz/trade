# Member setup

For live auto-trading, follow [live-setup.md](live-setup.md). This page also documents local verification and the shared CLI.

Open Source Tradebot is an independent project, not an official product of any strategy provider or broker. We are not financial advisers. You control your own agent, installation, settings and trading decisions, and use the code and instructions at your own risk. Read [the disclaimer](../DISCLAIMER.md) before proceeding. The code is provided under the [MIT License](../LICENSE).

## 1. Verify the release locally

Use your own computer or development environment with Node.js 22.23+. For agent-led setup, supply the publisher's instructions-site URL and [member prompt](member-agent-prompt.txt). The agent downloads a verified [API installation bundle](api-install.md) into a dedicated folder. No Git/GitHub account is required. From the extracted installation folder, run:

```sh
npm ci
npm run validate
npm run test:runtime
npm run demo
npm run cli -- setup
```

Nothing here needs an LLM API key. The agent helps you configure deterministic software. Setup starts in LIVE production mode with execution paused and disabled. Once connections and settings are verified, the member explicitly enables live trading as covered in the live guide; no simulation setup is required. Local files under `.local/`, `.env*`, `.dev.vars*`, `.wrangler/`, and generated outputs are ignored by Git.

## 2. Review your strategy and draft configuration

Only for local diagnostics, start `npm run cli -- serve` in a dedicated terminal. For Cloudflare setup follow [the hosted sequence](live-setup.md) instead and point the CLI at the verified Worker. Use another terminal for the following commands:

```sh
npm run cli -- strategies
npm run cli -- select-strategy overnight-condor-v1
npm run cli -- strategy-guide
npm run cli -- status
```

`select-strategy` and `select-tradier` edit the local **draft** `.local/config.json`. They do not change a running installation until `configure` succeeds. Example account selection (replace the placeholder privately):

```sh
# After private Tradier entry, show masked accounts and wait for the member to select one
npm run cli -- tradier-accounts
npm run cli -- select-tradier LAST_FOUR
```

Current member setup supports Tradier only. Account IDs are not API tokens, but ordinary output masks them. Never let the agent choose the first account automatically.

Edit `.local/config.json` using [config.example.json](../config.example.json) and [the versioned schema](../config.schema.json). Only `overnight-condor-v1` is supported. All of its policy fields are nested in `strategySettings`. For Tradier, select `{"kind":"MARKET"}`. Do not apply these execution choices to future strategies automatically.

The default price policy is `UNSET`; base quantities are zero and timing is null. The sample simulation settings are examples only. Your quantities, pricing, live timing and cancellation deadline remain explicit approval decisions.

```sh
npm run cli -- preview .local/config.json
npm run cli -- configure .local/config.json
```

The `revision` in the draft must equal the current revision reported by `status`. Each successful mutation increments it. Update the draft revision from status before another configuration write; stale writes fail with `CONFIG_REVISION_CONFLICT`. Review all settings before retrying.

## 3. Supply your own credentials only when connecting

The core simulation demo does not require any credential. Members obtain their API origin and individual API key privately from their chosen provider; this project does not issue keys or require access to provider infrastructure. That key unlocks alerts and webhook management, not broker access or live trading. Trusted agent instructions ship with this repository and are available through `strategy-guide`; a provider may supply a validated configuration proposal for the member to review. For an explicitly requested read-only broker connection, use [brokers.md](brokers.md). Enter secrets directly in your private terminal; input is hidden:

```sh
npm run cli -- secret TRADE_ALERT_API_ORIGIN
npm run cli -- secret TRADE_ALERT_API_KEY
npm run cli -- secret TRADIER_ACCESS_TOKEN
npm run cli -- connections
```

The CLI stores secrets in `.local/secrets.json` with mode 0600 inside a mode-0700 directory. Never paste values into chat, shell arguments, a screenshot, a URL, a tracked config, or an issue. For a hosted receiver use its secret store; a local secret file does not configure a Worker. Restart the local server after changing its secrets. `connections` checks the selected **draft** broker/account with read-only calls; it is not live-readiness approval.

## 4. Verify the provider, baseline and required signed webhook

Use the provider's API description and [provider-contract.md](provider-contract.md). The member key must belong to you. No installation requires access to provider internals. After storing your key and restarting the server, run:

```sh
npm run cli -- provider-check
```

This authenticates `GET /api/bot` and checks its version and fixed endpoint contract. It does not validate the alert snapshot, establish a baseline, register a callback, alter configuration or enable trading. Wait at least 30 seconds before `baseline` or another provider check; description checks and alert reads share the durable rate limit. If throttled, honor the provider retry interval. Then inspect an existing callback:

```sh
npm run cli -- webhook status
```

Only after a stable, member-owned HTTPS receiver exists and you approve registration:

```sh
npm run cli -- webhook register https://YOUR_HOST/webhooks/trade-alerts
```

If a callback already exists, the command stops. `--replace-existing` is an explicit destructive replacement choice; use it only after reviewing and approving the existing registration. The returned signing secret and verification token are stored privately and never printed. Install the **complete** `whsec_...` signing secret and webhook ID in the receiver before verification. A local loopback server is not publicly reachable and is not a public callback.

```sh
npm run cli -- webhook verify
npm run cli -- webhook test
npm run cli -- baseline
npm run cli -- diagnostics
```

`baseline` stores current source/expiration identities without trading. A signed provider test and an authorized API fetch are separate proofs. A test notification never orders. Revoked or disabled access must block new entries. Schema changes, missing fields, unauthorized access, or receiver setup failures leave readiness blocked. Do not work around them using cached data or permanent polling.

## 5. Manage your installation

The interface has no generic order placement command. All output is JSON; `--json` is accepted explicitly. The following use the running instance:

```sh
npm run cli -- status
npm run cli -- quantities 8 0 CURRENT_REVISION
npm run cli -- pause
npm run cli -- resume
npm run cli -- latest-alerts
npm run cli -- working-orders
npm run cli -- fills
npm run cli -- diagnostics
npm run cli -- export
npm run cli -- recover
```

Replace `CURRENT_REVISION` with the integer in `status`. Quantities affect only future unclaimed intents. Setting an index to zero does not cancel an order or close a position. `pause` prevents entries and repricing, while reconciliation and approved deadline cancellations continue. `resume` requires a baseline and signed test, and, in LIVE mode, an existing activation grant. Resume never creates a live activation grant. LIVE calendars are fetched from the selected broker; simulation uses synthetic fixtures.

Inspect an order with `working-orders`; if you explicitly want to cancel that bot-owned order, use `cancel OPAQUE_INTENT_ID` from that output. A queued cancellation is not a confirmed cancellation. Inspect status afterward.

For an explicitly deployed receiver, set `UTA_URL` to its approved HTTPS origin. The CLI still reads your private control token locally and never accepts it in a query string.

## Readiness report

The install ends with `status` and `diagnostics`. Live routing is available, but each member must complete [live setup](live-setup.md), review the `prepare-live` result and explicitly approve `activate-live`. New installations remain paused and inactive. The local process or hosted Worker obtains live session calendars and broker evidence when LIVE is selected. No automatic early exit is implemented. Read [validation.md](validation.md) for the distinction between development tests and real account validation.
