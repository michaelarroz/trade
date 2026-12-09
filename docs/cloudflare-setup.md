# Set up your own Cloudflare installation

Open Source Tradebot is independent MIT-licensed software, not owned or endorsed by an alert provider or broker. We are not financial advisers. You choose, operate, secure and monitor your installation and any changes your agent makes. Read DISCLAIMER.md first. Never send credentials in chat, a URL or a command argument.

## What your agent can do for you

These instructions are plain text in the verified installation bundle and in the publisher's versioned instructions API. The hosting step in `instructions.json` links to this guide. Give your coding agent the instructions-site URL; you do not need to read or run the commands below yourself.

With file, terminal, network and interactive-process access, your agent can install dependencies, prepare the Worker configuration, provision its SQLite Durable Object during deployment, upload privately entered secrets, register and test the webhook, and check the deployed service. There is no separate database website, manual SQL setup or required GitHub connection.

Creating an account is **not** the only human step. You must complete Cloudflare signup/email verification and any 2FA, sign in and authorize Wrangler, privately supply provider/broker credentials, and review the selected account, hosting plan and trading settings. Live activation remains a separate explicit decision. Your agent must not ask you to edit code or copy secrets between dashboards when its authorized tools can do the work. If the agent has no secure credential-entry surface, terminal/network access or required account permission, explain that specific blocker; do not ask for secrets in chat or claim setup is complete.

## Alert connections required

Member automated trading requires **both an authenticated alert API and a signed webhook**. The webhook signals that an alert changed; the runtime fetches its current details from the API before applying the member's settings. Every additional strategy needs both connections and a tested adapter, broker policy and recovery behavior. An arbitrary URL, key or strategy description is not a live integration. The separate synthetic model is for internal tests and is not an alternative live setup path.

## Choose the correct installation

There are three separate surfaces. The public Next.js website contains instructions and downloads only. The personal trading runtime receives your provider alerts and uses your own broker connection, with explicit live activation. The internal mobile simulation model is a separate practice application and cannot trade real accounts.

The existing live-capable runtime supports Overnight Options only. Its mobile multi-strategy successor is not live-ready: simultaneous rules, stocks, ETFs and long options in the internal model are simulation only. Use docs/internal-model.md for that model, not this live-runtime deployment procedure. No deployment is implied by installing the code.

## What you need

- A coding agent with permission to create files and run terminal commands on your computer.
- Your own Cloudflare account. Choose the Free plan if it is offered and sufficient; do not approve a paid enrollment automatically. Verify current signup and billing requirements in your own account.
- The verified source installation from the public instructions API, or the public [michaelarroz/trade repository](https://github.com/michaelarroz/trade) if you choose Git. No repository invitation is required. See docs/api-install.md for installation without GitHub.
- Node.js 22.23 or newer, npm, and access to the npm registry.
- Your own supported provider subscription/API access and broker account, when you reach connection setup. These services may charge separately.

Cloudflare's [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) describe free-tier quotas. The database is SQLite inside your own Durable Object; no separate database account is needed. Free quotas can cause requests or storage operations to fail when exceeded. Other applications share your account limits. Confirm actual capacity, logs and latency before relying on the host for trading.

## Agent walkthrough

Ask one question at a time. Complete technical work between questions. Do not choose the member's broker account, strategy quantities, risk or activation. The agent executes technical steps; the member completes authentication, private credential entry and actual decisions. Reuse existing explicit approvals rather than asking again.

1. **Install and test locally.** Read README.md, AGENTS.md and DISCLAIMER.md. Verify a pinned API bundle and extract into a new dedicated folder, or use an authorized source checkout. Run `npm ci`, `npm run validate`, `npm run test:runtime`, `npm run deploy:check` and `npm run demo`. These checks use synthetic evidence and mocked brokers, not real orders. A sidebar project is optional when folder access already works.
2. **Create the private local configuration.** Run `npm run cli -- setup`. It generates private installation files and a control token. The token authenticates administrative commands; it is not a broker key. Do not display or paste private files. New installs are paused with live trading off.
3. **Guide strategy and broker setup.** Follow docs/live-setup.md. Explain SPX/RUT (S&P 500 and Russell 2000 index options) and same-day allocation when quantities matter. Use the CLI private prompts for credentials. Let the member explicitly select their account and all settings. Overnight Options uses Tradier MARKET only and tastytrade LADDER only; do not copy these policies to a custom strategy.
4. **Authenticate Cloudflare.** Use the repository-pinned Wrangler installed by `npm ci`. Run `npx wrangler login` for a local browser, or `npx wrangler login --device` when the agent runs remotely or cannot receive the localhost callback. Have the member sign in and authorize their own account; the agent keeps the login process running until it completes. Do not copy callback URLs or tokens into chat. Inspect `npx wrangler whoami` privately and confirm the intended account. Retain its account ID privately as `CLOUDFLARE_ACCOUNT_ID` in the agent’s deployment environment, including the secret-upload subprocess. Do not display full account identifiers in routine summaries. Do not create a Cloudflare API token unless the member specifically chooses that alternative.
5. **Prepare a unique personal deployment.** Propose a unique name such as `my-tradebot-<random-suffix>` for the hosting review, then run `npm run cli -- deployment-plan MEMBER_CHOSEN_NAME`. It creates `.local/worker.json` without publishing. If a plan already exists, inspect it; do not overwrite or recreate the storage namespace. Run `npx wrangler deploy --config .local/worker.json --dry-run`. Review its name, endpoint, account, SQLite Durable Object and current free-tier limits. If the account has no workers.dev subdomain, include a proposed available subdomain in this same hosting review; it affects the account’s Workers URLs. Reuse any existing subdomain and never rename it silently.
6. **Ask for concrete hosting approval.** Present the prepared deployment, ownership and costs before deploying. No trade is authorized by hosting approval. After approval, run `npx wrangler deploy --config .local/worker.json` in an interactive terminal. On a first deployment, the pinned Wrangler can prompt to register a workers.dev subdomain; the agent answers with the approved name and confirms it. If unavailable, propose an alternative; do not send the member to configure it manually unless the CLI reports an account-specific blocker. Then run `npm run cli -- upload-secrets --confirm`. The upload uses private stdin. Never put a secret value after a command. Cloudflare creates the Durable Object binding from the template; a D1 database is not required.
7. **Verify the personal endpoint.** Use the returned HTTPS origin as `UTA_URL` in the local shell. Check health and authenticated status with the CLI. Check that unauthenticated control is denied. Wait for initial hostname propagation and retry read-only health checks with a bounded timeout; never retry an uncertain trading mutation. The public instructions URL is never the receiver or control endpoint.
8. **Verify webhook delivery.** Follow docs/live-setup.md and docs/provider-contract.md. Inspect any existing provider callback before registration; replacement requires explicit member approval. Register the personal HTTPS `/webhooks/trade-alerts` receiver, store signing credentials privately, upload changed secrets, and complete signed challenge/test delivery. The Overnight Options callback is a notification; its current alert is retrieved from the provider API under the documented rate limit.
9. **Verify recovery and limits.** Check real deployed alarms, CPU/subrequest limits, egress, provider delivery and encrypted backup/restore. Use an empty replacement installation for a restore test with the old runtime stopped. Never run two copies of one ledger. A local dry run is not cloud operational evidence.
10. **Review activation separately.** Complete baseline and current broker preflight. Show the member the exact proposal and obtain explicit live approval using the activation procedure. No successful install, preview, test alert or host deployment is permission to activate.

## After setup

Your alert receiver continues running without an open chat or browser. A signed notification schedules work immediately, but entry windows, feed rate limits, expiry and risk checks still apply. Persistent alarms handle follow-up checks and cancellations; they are not guaranteed real-time execution. An event-driven receiver removes a daily alert polling window, not the need for timers while orders are pending.

The current live runtime is controlled with the authenticated CLI/API. The separate mobile interface is a simulation model only. Review orders and fills in your broker account, inspect errors and paused states, and keep backups. Pausing new entries does not close filled positions. Follow docs/operations.md before upgrades or removal; preserve storage, receipts and source/expiration guards.

If a required integration or hosting check fails, leave live trading off and explain the specific blocker. Never place a real order as a connectivity test or silently upgrade a hosting plan.

## Verification scope and platform references

Reviewed December 6, 2026 against Cloudflare's documentation and the installed Wrangler CLI. `wrangler login --help` confirms device sign-in support. The pinned CLI implements first-time workers.dev registration during deployment. The repository supplies the Durable Object binding and SQLite migration, and `upload-secrets --confirm` sends the selected secrets to Wrangler using private stdin. Build and dry-run checks establish that these instructions and configurations can be consumed locally; they do **not** prove deployment into a new member account or successful hosted alert delivery.

- [Wrangler authentication](https://developers.cloudflare.com/workers/wrangler/commands/general/): browser and device authorization still require the account owner.
- [Durable Objects setup](https://developers.cloudflare.com/durable-objects/get-started/): Wrangler deploys the Worker and configured Durable Object.
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/): secrets can be installed through Wrangler without manually editing dashboard fields.
- [workers.dev routing](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/): a custom domain is not required for initial setup. Cloudflare recommends a route or custom domain for production and describes workers.dev as intended for personal/hobby use. Verify actual signed provider delivery before relying on any chosen endpoint; platform filtering or account restrictions can block automated clients.

Do not promise that account creation alone guarantees unattended setup, that a free endpoint is suitable for live trading, or that all accounts avoid additional Cloudflare verification. The acceptance evidence is the member's actual deployment, authenticated API check and signed webhook test, followed by the independent live-activation review.

## Connect a phone agent before the final activation review

Once the member-owned runtime is deployed, follow [mobile agents](mobile-agents.md) to configure the optional MCP/OAuth connection on that same runtime. The public instructions website is not the connection endpoint. Obtain each agent service's exact callback, prepare the private owner key without reading it into agent output, and get member approval before uploading the additional settings. Setting/changing runtime secrets revokes activation and baseline proofs; finish webhook, baseline and preflight verification afterward.

The member signs in to their chosen agent, grants access and stores their owner key privately. Verify status and pause from the actual intended phone while trading remains paused. Agent/service plan limitations are real setup blockers, not a reason to expose unauthenticated controls. The dedicated review pages are hosted only in the member's runtime, with no publisher account, shared database or project-operated relay.
