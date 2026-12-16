# Member live setup

This guide is for your own agent and your own installation. Read [the disclaimer](../DISCLAIMER.md). This independent MIT project is not operated or endorsed by any strategy provider or broker. Its contributors are not financial advisers. You choose and control your account, settings, hosting and activation.

Current member setup supports Tradier only. Live routing exists in the code. Development tests use mocked broker responses; they cannot establish your account's permissions, quote entitlement, actual fills or hosting reliability. The setup checks below run against your own authorized integrations before activation. A successful preview does not guarantee a fill.

Both an authenticated alert API and a signed webhook are required for member automated trading. Additional strategies need both connections and a tested adapter; API-only, webhook-only and natural-language-only live setup are not supported.

## One installation, guided through activation

The normal member path creates one permanent installation directly in LIVE production mode, with paused=true and liveEnabled=false. Practice checks use synthetic data or mocked connections while real trading stays disabled; they do not require a second deployment. Continue configuring that same installation, preserve its database and credentials, and activate it only after the member's final review. Do not offer an isolated test Worker as the default member setup. The separate connection-test procedure in docs/mobile-agents.md is for an explicitly requested diagnostic or development test.

Guide the member through broker connection and account selection, then their strategy's API and webhook, then remaining settings, hosting, phone connection and final activation. Explain webhook requirements when collecting the API connection; actual registration and signed delivery verification require the member's deployed HTTPS receiver. Ask one question or request one action at a time, skip already completed decisions, and perform the technical work between questions.

After any successful installation, hosting or phone check, resume the next incomplete step rather than ending setup:

1. **Broker.** Explain that this release uses Tradier, then guide the member to its regular API Access page and private credential entry. Preserve existing keys; do not regenerate a key used by another app. Check the connection read-only and show masked accounts. Ask explicitly which account to use, even if only one is returned. Do not submit orders to test connectivity.
2. **Strategy API.** Once the account is confirmed, ask which authorized alert service they will connect, if not already known. Explain that the API retrieves alert details and the signed webhook notifies the bot when an alert arrives. Obtain the actual HTTPS API origin and key through private entry, one step at a time; verify the supported contract and adapter. Never request keys in chat or invent a provider address.
3. **Signed webhook.** Prepare the member's own receiver, obtain any outstanding hosting approval and deploy it. Inspect existing callback registration before making changes. Explain and obtain registration/replacement approval, save signing credentials privately, and complete the signed challenge and test. A key alone does not complete this connection. Keep trading off and continue to settings, baseline and preflight checks.

For example, after a phone check with no broker configured: “Your phone connection works. Trading is still off. Please enter your Tradier API token in the private setup window.” After a broker account is confirmed: “Your broker connection is verified and trading is still off. Which alert service will you connect?” Ask the next unanswered question if either choice is already known.

The connected phone agent does not have credential-entry or deployment tools. The setup agent with private terminal access performs these steps; do not ask a member to paste keys into their phone chat. If resuming an explicitly isolated development test, inspect its approved purpose before changing hosted credentials or configuration. Do not silently convert it, reset its ledger, or repeat signup and installation. Prepare any proposed transition separately for the owner's review; otherwise leave the test isolated and follow this normal guide for the member installation.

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

The agent should prepare one plain-language settings review from the authenticated provider's validated `configurationProposal`, when supplied. Choose your own base quantities and account; preserve choices already approved. Review the proposed timing and pricing together instead of answering a separate question for each technical field. Provider defaults remain proposals, never automatic approvals. If the provider has not supplied a required setting, identify the gap and keep setup incomplete; do not invent missing settings.

```sh
# After private Tradier entry, show masked accounts and wait for the member to select one
npm run cli -- tradier-accounts
npm run cli -- select-tradier LAST_FOUR
```

Account selection edits the local draft only. Setup already uses LIVE production mode. The running service remains inactive until explicit activation.

Review `.local/config.json` against `config.schema.json` and [the strategy guide](overnight-options.md). Keep `paused=true` and `liveEnabled=false` while configuring. Choose SPX/RUT base quantities; matching-day eligibility can halve both allocations. Tradier's Overnight Options pricing is `{"kind":"MARKET"}`.

The consolidated proposal must include entry-open, last-entry and cancellation offsets relative to cash close. The setup agent validates these values against the installed schema and broker policy before presenting the review. This release routes regular-session Day orders only. The cancellation offset must be at most 15 minutes after cash close; the entry cutoff must be earlier than or equal to cancellation. It does not enable Curb or overnight-session routing. The agent checks broker support for the intended window. Real-time quote checks and previews continue before entry/repricing.

For market orders, the modeled wing-width risk estimate is not a guaranteed loss cap or credit floor. Unfilled remainders are monitored and canceled at the approved deadline. There is no automatic early-exit strategy here.

## 3. Enter credentials privately

For both connections, prefer [one private setup window](private-setup.md). The member saves each step and waits for the agent; the agent checks it before opening the next step in the same tab. No new credential window is needed between broker and provider.

Obtain the HTTPS API origin and your individual API key privately from your chosen alert provider. Its API and signed webhook must implement [the supported contract](provider-contract.md). No provider address is built into the code. It gives alert and webhook access and may supply a validated configuration proposal. It does not provide broker credentials or authority to change settings. This repository supplies the trusted agent instructions.

If your provider offers a complete private connection block, your local setup agent can open the one-paste window with `npm run cli -- provider-import`; follow [provider handoff](provider-handoff.md). Paste the block only in that private local window. This saves the origin and key together and does not upload or activate anything.

Otherwise, use private terminal prompts:

Broker credentials can also use a local private window: the setup agent runs `npm run cli -- broker-import tradier` and opens the returned address on the same computer. The member fills it privately; the agent reads only the success result. See [broker setup](brokers.md). Hosted secret upload and account selection remain separate steps.

```sh
npm run cli -- secret TRADE_ALERT_API_ORIGIN
npm run cli -- secret TRADE_ALERT_API_KEY
npm run cli -- secret TRADIER_ACCESS_TOKEN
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

If phone management is requested, finish [linking the phone](mobile-agents.md) while paused, before final webhook testing and baseline. Secret changes invalidate prior proofs. If already registered and verified, use a fresh signed test after the last upload without replacing the callback.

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
npm run cli -- status
# The hosted calendar diagnostic needs the selected account saved first.
npm run cli -- calendar-check
# Honor the provider fetch interval after baseline before running this check.
npm run cli -- prepare-live
```

Compare the saved revision, masked account, quantities, timing and pricing with the reviewed draft. The calendar diagnostic is for the agent and does not require an open session. Respect the provider interval (at least 30 seconds) between description, baseline and activation checks. On a rate limit, honor the longer indicated delay and retry only the blocked read after checking status. Do not repeat registration or submission.

`prepare-live` is an internal setup check, not a separate member task. It verifies complete reviewed settings, the baseline and signed webhook test, and current broker/account and alert API access. It can run outside trading hours, on holidays, or with no eligible alerts. It does not require a matching trade pair, open session, quotes or order previews. The final setup review explicitly says that confirming will enable real automatic trading. Once the member confirms, complete activation immediately as part of setup rather than asking them to return to enable it later. Calendar, eligibility, expiry, exact contracts, quotes, margin/fee previews and duplicate guards are evaluated when each actual trade is considered. A SKIP or an old baseline alert is never converted into a new trade by activation.

The command returns a proposal ID, configuration revision, connection results and a 10-minute approval deadline. It submits no real order. The agent must show this result, verified broker/API/webhook connections and the full configuration to you in one final review. Your explicit “Enable live trading” confirmation for that account/configuration is the activation decision; do not add another simulation step or ask for the same approval again:

```sh
npm run cli -- activate-live PROPOSAL_ID --confirm-live
npm run cli -- status
npm run cli -- diagnostics
```

This is the step that enables real money-moving actions. It resumes eligible future entries and approved deadline cancellation. An expired proposal, changed configuration, missing grant or incorrect confirmation blocks activation. Every actual submission still needs fresh provider authorization and broker preflight. Activation is not a promise that a trade will occur or fill.

Save an encrypted state backup to a private file:

```sh
npm run cli -- backup .local/state-backup.json
```

Keep your CONTROL_TOKEN separately in secure private storage; restoring the archive requires that same token. Also preserve your own original API credentials. Follow [operations.md](operations.md) for monitoring and recovery.

## 6. Operate

Use `status`, `diagnostics`, `working-orders`, `fills` and paginated `alert-history`. Read persistent notices as part of each status review. Full observed feed versions and notification outcomes, including SKIP, remain in the hosted database without automatic expiry; the short-lived processing cache is separate. `pause` stops entries/repricing while existing-order reconciliation and approved deadline cancellation continue. `deactivate-live` also revokes activation. Neither closes filled positions. Changing quantities through the CLI pauses and deactivates LIVE mode; review and activate the new configuration before new entries. Broker/account changes are refused while unresolved orders or unclosed live positions remain.

Credential changes revoke activation and require a fresh baseline and signed test. Do not reset state or switch accounts to escape UNKNOWN orders. Use `recover`, preserve all order IDs, and follow the broker-specific recovery instructions.

## Optional phone agent connection

Before final activation, offer the member-owned connection described in [mobile agents](mobile-agents.md). Configure and test it while paused, before completing the final webhook/baseline/preflight sequence: changing runtime secrets revokes activation and prior baseline/test proofs. Status and pause must work from the member's actual intended mobile client before phone management is marked ready. A settings or activation proposal alone performs no mutation; the member privately authenticates and approves the exact change on their own runtime. Do not use the simulation model as a substitute or transmit credentials to the publisher.
