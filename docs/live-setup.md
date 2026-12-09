# Member live setup

This guide is for your own agent and your own installation. Read [the disclaimer](../DISCLAIMER.md). This independent MIT project is not operated or endorsed by any strategy provider or broker. Its contributors are not financial advisers. You choose and control your account, settings, hosting and activation.

Live routing exists in the code. Development tests use mocked broker responses; they cannot establish your account's permissions, quote entitlement, actual fills or hosting reliability. The setup checks below run against your own authorized integrations before activation. A successful preview does not guarantee a fill.

Both an authenticated alert API and a signed webhook are required for member automated trading. Additional strategies need both connections and a tested adapter; API-only, webhook-only and natural-language-only live setup are not supported.

## 1. Install and test

Give your agent the publisher's instructions-site URL and [member setup prompt](member-agent-prompt.txt). Follow [API installation](api-install.md) to download and verify a pinned source bundle into a dedicated empty folder. No Git, GitHub account or repository clone is required. If folder permissions are missing, the agent guides that step; sidebar organization is optional when access already works. An existing installation must follow the operations/update guide rather than a fresh extraction.

Install Node.js 22.23+, then run these commands from the extracted installation folder:

```sh
npm ci
npm run validate
npm run test:runtime
npm run demo
npm run cli -- setup
npm run cli -- select-strategy overnight-condor-v1
npm run cli -- strategy-guide
```

These steps do not place orders. No LLM API key is required for the running bot.

## 2. Choose your own account and settings

Ask the agent to explain each setting and record your choices. Do not accept invented default quantities, risk limits or entry windows.

```sh
npm run cli -- select-mode live
npm run cli -- select-broker tradier production YOUR_ACCOUNT_ID
```

For tastytrade, replace `tradier` with `tastytrade`. These edit the local draft only. LIVE requires the production environment. The running service remains inactive until explicit activation.

Review `.local/config.json` against `config.schema.json` and [the strategy guide](overnight-options.md). Keep `paused=true` and `liveEnabled=false` while configuring. Choose SPX/RUT base quantities; matching-day eligibility can halve both allocations. Tradier's Overnight Options pricing is `{"kind":"MARKET"}`. tastytrade uses the proposed 1.95 start, 0.05 decrement, 5-second scheduling target, and SPX 1.40 / RUT 1.35 floors, subject to your review.

Choose entry-open, last-entry and cancellation offsets relative to the broker calendar's cash close, plus quote-age, contract, modeled-loss, fee and buying-power limits. This release routes regular-session Day orders only. The cancellation offset must be at most 15 minutes after cash close; the entry cutoff must be earlier than or equal to cancellation. It does not enable Curb or overnight-session routing. The member/agent must confirm broker support for the intended window. Real-time quote checks and previews continue before entry/repricing.

For market orders, the modeled wing-width risk estimate is not a guaranteed loss cap or credit floor. For tastytrade, a partial fill stops further repricing; the remaining order stays at its current limit until filled or canceled at the approved deadline. Neither broker has an automatic early-exit strategy here.

## 3. Enter credentials privately

Obtain the HTTPS API origin and your individual API key privately from your chosen alert provider. Its API and signed webhook must implement [the supported contract](provider-contract.md). No provider address is built into the code. It gives alert and webhook access; it does not provide broker credentials or bot configuration instructions. This repository supplies the instructions.

Use private terminal prompts:

```sh
npm run cli -- secret TRADE_ALERT_API_ORIGIN
npm run cli -- secret TRADE_ALERT_API_KEY
npm run cli -- secret TRADIER_ACCESS_TOKEN
# For tastytrade instead of the Tradier token:
npm run cli -- secret TASTYTRADE_CLIENT_SECRET
npm run cli -- secret TASTYTRADE_REFRESH_TOKEN
npm run cli -- connections
```

Follow [broker setup](brokers.md) for account approval and personal credentials. Never paste secrets in chat, command arguments, screenshots or tracked files. `connections` is a read-only check of the selected draft account; it does not activate trading.

Tradier members use the regular **API Access** token. Its separate **AI Agent Trading / MCP** connection is optional and is not required for this frontend-free bot. Your agent uses this project's CLI for setup and operation; the service sends orders through the regular brokerage API.

## 4. Install a permanent receiver

For normal unattended use, have your agent follow [the Cloudflare walkthrough](cloudflare-setup.md) to prepare and approve your personal Cloudflare deployment. The agent can generate its configuration and run a dry run before asking you to approve deployment. Cloudflare signup, 2FA and billing choices belong to you. An open chat is not permanent hosting.

Use the exact HTTPS origin returned by deployment:

```sh
export UTA_URL=https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev
npm run cli -- upload-secrets --confirm
npm run cli -- status
npm run cli -- provider-check
```

`upload-secrets --confirm` changes the selected hosted Worker's secrets; review `.local/worker.json` first. It passes values privately to Wrangler over stdin and prints names only. It does not deploy code. Local operation through `serve` is also supported, but the process must stay running and you need your own stable public HTTPS ingress for signed callbacks.

Inspect the existing provider callback before registration:

```sh
npm run cli -- webhook status
npm run cli -- webhook register https://YOUR_WORKER.YOUR_SUBDOMAIN.workers.dev/webhooks/trade-alerts
npm run cli -- upload-secrets --confirm
npm run cli -- webhook verify
npm run cli -- webhook test
```

If a callback exists, stop and review it. Registration replaces it; use `--replace-existing` only after the member explicitly approves replacement. The registration's returned signing secret is saved privately; upload it before verification. Verification has a 30-minute deadline. A signed test never trades.

Wait at least 30 seconds after a provider-check/feed fetch, honoring longer retry intervals, then baseline existing alerts:

```sh
npm run cli -- baseline
npm run cli -- status
```

Baseline consumes existing source/expiration identities without opening positions. The bot waits for later eligible alerts. Do not delete baseline guards to trade an already-consumed alert.

## 5. Review and activate

Update the draft's `revision` from the running `status`. Confirm `mode=LIVE`, `environment=production`, your explicit account, `paused=true`, `liveEnabled=false`, and your approved strategy settings.

```sh
npm run cli -- preview .local/config.json
npm run cli -- configure .local/config.json
npm run cli -- prepare-live
```

`prepare-live` requires the baseline and signed test. It checks a current matching alert pair, broker session dates, exact PM contracts, quotes, permissions through preview, buying power, fees and configured risk limits. It must run during your configured prior-day entry window with current listed contracts and quotes. Outside that window it will block; complete the other setup in advance and return during the approved session. A SKIP is never overridden, even when its contracts can be previewed.

The command returns a proposal ID, configuration revision, preview results and a 10-minute approval deadline. It submits no real order. The agent must show this result and the full configuration to you in plain language. Only after you explicitly approve real automatic trading for that account/configuration:

```sh
npm run cli -- activate-live PROPOSAL_ID --confirm-live
npm run cli -- status
npm run cli -- diagnostics
```

This is the step that enables real money-moving actions. It resumes eligible future entries and the approved ladder/cancellation behavior. An expired proposal, changed configuration, missing grant or incorrect confirmation blocks activation. Every actual submission still needs fresh provider authorization and broker preflight. Activation is not a promise that a trade will occur or fill.

Save an encrypted state backup to a private file:

```sh
npm run cli -- backup .local/state-backup.json
```

Keep your CONTROL_TOKEN separately in secure private storage; restoring the archive requires that same token. Also preserve your own original API/OAuth credentials. Follow [operations.md](operations.md) for monitoring and recovery.

## 6. Operate

Use `status`, `diagnostics`, `working-orders` and `fills`. `pause` stops entries/repricing while existing-order reconciliation and approved deadline cancellation continue. `deactivate-live` also revokes activation. Neither closes filled positions. Changing quantities through the CLI pauses and deactivates LIVE mode; review and activate the new configuration before new entries. Broker/account changes are refused while unresolved orders or unclosed live positions remain.

Credential changes revoke activation and require a fresh baseline and signed test. A tastytrade refresh-token rotation is encrypted in durable storage automatically. Do not reset state or switch accounts to escape UNKNOWN orders. Use `recover`, preserve all order IDs, and follow the broker-specific recovery instructions.

## Optional phone agent connection

Before final activation, offer the member-owned connection described in [mobile agents](mobile-agents.md). Configure and test it while paused, before completing the final webhook/baseline/preflight sequence: changing runtime secrets revokes activation and prior baseline/test proofs. Status and pause must work from the member's actual intended mobile client before phone management is marked ready. A settings or activation proposal alone performs no mutation; the member privately authenticates and approves the exact change on their own runtime. Do not use the simulation model as a substitute or transmit credentials to the publisher.
