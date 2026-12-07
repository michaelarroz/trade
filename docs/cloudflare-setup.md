# Set up your own Cloudflare installation

Open Source Tradebot is independent MIT-licensed software, not owned or endorsed by an alert provider or broker. We are not financial advisers. You choose, operate, secure and monitor your installation and any changes your agent makes. Read DISCLAIMER.md first. Never send credentials in chat, a URL or a command argument.

## Choose the correct installation

There are three separate surfaces. The public Next.js website contains instructions and downloads only. The personal trading runtime receives your provider alerts and uses your own broker connection, with explicit live activation. The internal mobile simulation model is a separate practice application and cannot trade real accounts.

The existing live-capable runtime supports Infolytics only. Its mobile multi-strategy successor is not live-ready: simultaneous rules, stocks, ETFs and long options in the internal model are simulation only. Use docs/internal-model.md for that model, not this live-runtime deployment procedure. No deployment is implied by installing the code.

## What you need

- A coding agent with permission to create files and run terminal commands on your computer.
- Your own Cloudflare account. Choose the Free plan if it is offered and sufficient; do not approve a paid enrollment automatically. Verify current signup and billing requirements in your own account.
- The verified source installation from the public instructions API, or repository access if you choose Git. A private repository link does not grant access. See docs/api-install.md for installation without GitHub.
- Node.js 22.23 or newer, npm, and access to the npm registry.
- Your own supported provider subscription/API access and broker account, when you reach connection setup. These services may charge separately.

Cloudflare's [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) and [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/) describe free-tier quotas. The database is SQLite inside your own Durable Object; no separate database account is needed. Free quotas can cause requests or storage operations to fail when exceeded. Other applications share your account limits. Confirm actual capacity, logs and latency before relying on the host for trading.

## Agent walkthrough

Ask one question at a time. Complete technical work between questions. Do not choose the member's broker account, strategy quantities, risk or activation. A member may need to complete Cloudflare sign-in or private credential entry themselves.

1. **Install and test locally.** Read README.md, AGENTS.md and DISCLAIMER.md. Verify a pinned API bundle and extract into a new dedicated folder, or use an authorized source checkout. Run `npm ci`, `npm run validate`, `npm run test:runtime`, `npm run deploy:check` and `npm run demo`. These checks use synthetic evidence and mocked brokers, not real orders. A sidebar project is optional when folder access already works.
2. **Create the private local configuration.** Run `npm run cli -- setup`. It generates private installation files and a control token. The token authenticates administrative commands; it is not a broker key. Do not display or paste private files. New installs are paused with live trading off.
3. **Guide strategy and broker setup.** Follow docs/live-setup.md. Explain SPX/RUT (S&P 500 and Russell 2000 index options) and same-day allocation when quantities matter. Use the CLI private prompts for credentials. Let the member explicitly select their account and all settings. Infolytics uses Tradier MARKET only and tastytrade LADDER only; do not copy these policies to a custom strategy.
4. **Authenticate Cloudflare.** Run `npx wrangler login` and have the member authorize their own account in the browser. Inspect the authenticated account using `npx wrangler whoami` privately; confirm the intended account with the member. Do not put full account identifiers in routine summaries.
5. **Prepare a unique personal deployment.** Ask for the Worker name and run `npm run cli -- deployment-plan MEMBER_CHOSEN_NAME`. It creates `.local/worker.json` without publishing. If a plan already exists, inspect it; do not overwrite or recreate the storage namespace. Run `npx wrangler deploy --config .local/worker.json --dry-run`. Review its name, endpoint, account, SQLite Durable Object and current free-tier limits.
6. **Ask for concrete hosting approval.** Present the prepared deployment, ownership and costs before deploying. No trade is authorized by hosting approval. After approval, run `npx wrangler deploy --config .local/worker.json` and `npm run cli -- upload-secrets --confirm`. The upload uses private stdin. Never put a secret value after a command. Cloudflare creates the Durable Object binding from the template; a D1 database is not required.
7. **Verify the personal endpoint.** Use the returned HTTPS origin as `UTA_URL` in the local shell. Check health and authenticated status with the CLI. Check that unauthenticated control is denied. The public instructions URL is never the receiver or control endpoint.
8. **Verify webhook delivery.** Follow docs/live-setup.md and docs/provider-contract.md. Inspect any existing provider callback before registration; replacement requires explicit member approval. Register the personal HTTPS `/webhooks/trade-alerts` receiver, store signing credentials privately, upload changed secrets, and complete signed challenge/test delivery. The Infolytics callback is a notification; its current alert is retrieved from the provider API under the documented rate limit.
9. **Verify recovery and limits.** Check real deployed alarms, CPU/subrequest limits, egress, provider delivery and encrypted backup/restore. Use an empty replacement installation for a restore test with the old runtime stopped. Never run two copies of one ledger. A local dry run is not cloud operational evidence.
10. **Review activation separately.** Complete baseline and current broker preflight. Show the member the exact proposal and obtain explicit live approval using the activation procedure. No successful install, preview, test alert or host deployment is permission to activate.

## After setup

Your alert receiver continues running without an open chat or browser. A signed notification schedules work immediately, but entry windows, feed rate limits, expiry and risk checks still apply. Persistent alarms handle follow-up checks and cancellations; they are not guaranteed real-time execution. An event-driven receiver removes a daily alert polling window, not the need for timers while orders are pending.

The current live runtime is controlled with the authenticated CLI/API. The separate mobile interface is a simulation model only. Review orders and fills in your broker account, inspect errors and paused states, and keep backups. Pausing new entries does not close filled positions. Follow docs/operations.md before upgrades or removal; preserve storage, receipts and source/expiration guards.

If a required integration or hosting check fails, leave live trading off and explain the specific blocker. Never place a real order as a connectivity test or silently upgrade a hosting plan.
