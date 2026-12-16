# Set up your own Cloudflare installation

Open Source Tradebot is independent MIT-licensed software, not owned or endorsed by an alert provider or broker. We are not financial advisers. You choose, operate, secure and monitor your installation and any changes your agent makes. Read DISCLAIMER.md first. Never send credentials in chat, a URL or a command argument.

## What your agent can do for you

These instructions are plain text in the verified installation bundle and in the publisher's versioned instructions API. The hosting step in `instructions.json` links to this guide. Give your coding agent the instructions-site URL; you do not need to read or run the commands below yourself.

With file, terminal, network and interactive-process access, your agent can install dependencies, prepare the Worker configuration, provision its SQLite Durable Object during deployment, upload privately entered secrets, register and test the webhook, and check the deployed service. There is no separate database website, manual SQL setup or required GitHub connection.

Creating an account is **not** the only human step. You must complete Cloudflare signup/email verification and any 2FA, sign in and authorize Wrangler, privately supply provider/broker credentials, and review the selected account, hosting plan and trading settings. Your final setup review must explicitly authorize live trading. Your agent must not ask you to edit code or copy secrets between dashboards when its authorized tools can do the work. If the agent has no secure credential-entry surface, terminal/network access or required account permission, explain that specific blocker; do not ask for secrets in chat or claim setup is complete.

The standard member prompt is sufficient to start this workflow. Do not ask the member to write a second technical prompt, find CLI commands, configure a database or discover a callback path themselves. Check the available tools first. If account creation is needed, ask which email the member wants to use, open the official Cloudflare signup page with browser tools when available, and prefill only that approved email. The member enters their password privately, completes any human/email verification, reviews terms and submits signup. Verify the dashboard afterward. If the email already has an account, guide sign-in instead. If browser tools are unavailable, provide the official signup link and one clear action; never claim signup was automated. A Cloudflare account does not require adding a domain for this Worker setup.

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

## Required cloud-save checkpoint — handled by the setup agent

The member must never need to know that an upload command exists. Treat cloud saving and verification as required installation work, not an optional task to suggest later. Do not continuously synchronize a laptop directory: the Cloudflare installation is authoritative after setup.

Before the hosting approval, explain: “I’ll install your bot in your Cloudflare account, store your broker and alert-feed credentials there as Worker secrets, and save your approved settings in its database. Once verified, your laptop and chat can be closed. Trading starts only when you confirm the final setup review.” Include this data transfer in the concrete hosting review. Reuse approval covering that exact account, destination and credentials; ask only when scope or authorization is missing.

The setup agent completes these checkpoints without waiting for the member to ask for an upload:

| Change | Agent action | Required evidence |
| --- | --- | --- |
| Initial software installation | Deploy the reviewed Worker to the member’s approved Cloudflare account. | Correct HTTPS origin and authenticated hosted status. |
| Initial broker and provider credentials | Once the required credentials are available, run `upload-secrets --confirm` against the reviewed Worker configuration using private stdin. | Successful upload plus hosted connection checks; local `connections` alone is not proof of hosted credentials. |
| New webhook signing credentials | Upload the returned signing secret and webhook ID before challenge verification. | Signed challenge and `webhook.test` received by the hosted runtime. |
| Agent connection credentials | Upload approved MCP/OAuth settings before the actual phone connection test. | Hosted agent connection and successful phone status check. |
| Approved trading settings | Target the hosted `UTA_URL`, read its current revision, preview and configure only the approved changes, then read back status. | Masked account, revision, quantities, pricing, timing and activation state match the intended change. |
| Later authorized software changes | Back up and check compatibility, deploy to the same Worker/storage identity, then verify the hosted result. | Deployment success, preserved ledger/settings and relevant hosted checks. |

If a required credential or approval is not yet available, record cloud saving as pending and continue other independent setup work. Do not call a local save a cloud save. Never overwrite newer remote settings from a stale draft. Credential/settings changes may revoke activation: report the actual hosted state and follow the member review flow without silently re-enabling it.

After verification, say: “Your credentials and approved settings are saved in your Cloudflare account. I verified the hosted connections. Your bot does not need your laptop to stay on. Trading is [actual verified state].” If verification failed, name the concrete blocker instead. Complete this checkpoint before reporting setup finished. The member receives plain-language progress, not commands or a request to upload files themselves.

## Agent walkthrough

Ask one question at a time. Complete technical work between questions. Do not choose the member's broker account, strategy quantities, pricing, timing or activation. The agent executes technical steps; the member completes authentication, private credential entry and actual decisions. Reuse existing explicit approvals rather than asking again.

Use one permanent, live-capable member installation, initially paused. Local practice tests and deployment checks are stages of this same setup, not a separate test deployment the member must later replace. Reserve the isolated `--agent-test` workflow for an explicitly requested diagnostic/development test. Follow the continuation sequence in docs/live-setup.md after every successful check: broker/account, strategy API and signed webhook, remaining settings/hosting/phone checks, then separate live approval. Skip completed steps; webhook delivery verification must wait for the approved HTTPS receiver.

1. **Install and test locally.** Read README.md, AGENTS.md and DISCLAIMER.md. Verify a pinned API bundle and extract into a new dedicated folder, or use an authorized source checkout. Run `npm ci`, `npm run validate`, `npm run test:runtime`, `npm run deploy:check` and `npm run demo`. These checks use synthetic evidence and mocked brokers, not real orders. A sidebar project is optional when folder access already works.
2. **Create the private local configuration.** Run `npm run cli -- setup`. It generates private installation files and a control token. The token authenticates administrative commands; it is not a broker key. Do not display or paste private files. New installs are paused with live trading off.
3. **Guide strategy and broker setup.** Follow docs/live-setup.md. Explain SPX/RUT (S&P 500 and Russell 2000 index options) and same-day allocation when quantities matter. Use the CLI private prompts for credentials. Let the member explicitly select their account and all settings. Current member setup supports Tradier only; Overnight Options uses MARKET orders; do not copy these policies to a custom strategy.
4. **Authenticate Cloudflare.** Use the repository-pinned Wrangler installed by `npm ci`. Request only the needed scopes: `npx wrangler login --scopes account:read user:read workers:write workers_scripts:write` for a local browser, adding `--device` when the agent runs remotely or cannot receive the localhost callback. Wrangler adds background refresh access itself. Do not request billing-write or unrelated product permissions. Have the member sign in and authorize their own account; the agent keeps the login process running until it completes. With browser tools, open the verification page and prepare the permission review; the member approves it themselves. If the device code expires, start a fresh login and explain that the previous code expired. Do not copy callback URLs or tokens into chat. Inspect `npx wrangler whoami` privately and confirm the intended account. Retain its account ID privately as `CLOUDFLARE_ACCOUNT_ID` in the agent’s deployment environment, including the secret-upload subprocess. Do not display full account identifiers in routine summaries. Do not create a Cloudflare API token unless the member specifically chooses that alternative. Preserve unrelated projects' authentication; use an isolated CLI profile/configuration where supported, verify which location Wrangler actually uses, and never change the user's HOME to force isolation.
5. **Prepare a unique personal deployment.** Propose a unique name such as `my-tradebot-<random-suffix>` for the hosting review, then run `npm run cli -- deployment-plan MEMBER_CHOSEN_NAME`. It creates `.local/worker.json` without publishing. If a plan already exists, inspect it; do not overwrite or recreate the storage namespace. Run `npx wrangler deploy --config .local/worker.json --dry-run`. Review its name, endpoint, account, SQLite Durable Object and current free-tier limits. If the account has no workers.dev subdomain, include a proposed available subdomain in this same hosting review; it affects the account’s Workers URLs. Reuse any existing subdomain and never rename it silently.
6. **Ask for concrete hosting approval.** Present the prepared deployment, ownership and costs before deploying. No trade is authorized by hosting approval. After approval, establish the reviewed workers.dev subdomain **before deployment**, using the procedure below. Do not rely on an interactive prompt: the pinned Wrangler can detect an AI agent and automatically register the package name instead. Once the exact approved subdomain is verified, run `npx wrangler deploy --config .local/worker.json`. If the name is unavailable, propose an alternative; do not send the member to configure it manually unless an account-specific blocker prevents agent setup. Then run `npm run cli -- upload-secrets --confirm`. The upload uses private stdin. Never put a secret value after a command. Cloudflare creates the Durable Object binding from the template; a D1 database is not required.
7. **Verify the personal endpoint.** Use the returned HTTPS origin as `UTA_URL` in the local shell. Check health and authenticated status with the CLI. Check that unauthenticated control is denied. Wait for initial hostname propagation and retry read-only health checks with a bounded timeout; never retry an uncertain trading mutation. The public instructions URL is never the receiver or control endpoint.
8. **Link any requested phone agent, then verify webhook delivery.** Use [mobile agents](mobile-agents.md) while paused. Complete secret uploads before the final signed test and baseline.  Follow docs/live-setup.md and docs/provider-contract.md. Inspect any existing provider callback before registration; replacement requires explicit member approval. Register the personal HTTPS `/webhooks/trade-alerts` receiver, store signing credentials privately, upload changed secrets, and complete signed challenge/test delivery. The Overnight Options callback is a notification; its current alert is retrieved from the provider API under the documented rate limit.
9. **Verify recovery and limits.** Check real deployed alarms, CPU/subrequest limits, egress, provider delivery and encrypted backup/restore. Use an empty replacement installation for a restore test with the old runtime stopped. Never run two copies of one ledger. A local dry run is not cloud operational evidence.
10. **Finish setup enabled.** Complete baseline, signed webhook and broker/API connection checks. Show the member the exact proposal and obtain explicit live approval using the activation procedure. No successful install, preview, test alert or host deployment is permission to activate.

## Establish the approved workers.dev subdomain before deployment

The agent performs this step using the already authorized Cloudflare account. It is covered by the concrete hosting approval; an existing account subdomain must be reused unchanged.

1. Read `GET https://api.cloudflare.com/client/v4/accounts/{account_id}/workers/subdomain` with the authorized account credential. A successful response supplies the existing subdomain. Reuse it and stop this step. Distinguish Cloudflare's explicit missing-subdomain response from an authentication, permission or network failure; those failures are not permission to create or rename anything.
2. Only when the account has no subdomain and the member approved the proposed name, call `PUT` on that same endpoint with JSON `{ "subdomain": "APPROVED_NAME" }`. This [documented creation API](https://developers.cloudflare.com/api/workers/subdomains/methods/update/) accepts Workers Scripts Write permission. It is not a rename operation for existing accounts.
3. Read the subdomain again and require an exact match before deployment. If creation returns a conflict or the outcome is uncertain, inspect current state before taking another action. Ask for a new name only if the approved name is unavailable. Never delete or rename an existing subdomain to work around a conflict.

Use an in-process HTTPS request with the credential loaded privately from the verified isolated Wrangler credential store or authorized secure environment. Never print credential files, put bearer tokens in command arguments, or copy them into chat. Keep response reporting to status and the nonsecret hostname; do not dump provider errors. If the credential store cannot be accessed securely, use the authenticated Cloudflare dashboard through browser tools and verify the reviewed hostname there. Stop for owner authentication or an account-specific blocker when required.

## After setup

Your alert receiver continues running without an open chat or browser. A signed notification schedules work immediately, but entry windows, feed rate limits, expiry and broker validation still apply. Persistent alarms handle follow-up checks and cancellations; they are not guaranteed real-time execution. An event-driven receiver removes a daily alert polling window, not the need for timers while orders are pending.

The current live runtime is controlled with the authenticated CLI/API. The separate mobile interface is a simulation model only. Review orders and fills in your broker account, inspect errors and paused states, and keep backups. Pausing new entries does not close filled positions. Follow docs/operations.md before upgrades or removal; preserve storage, receipts and source/expiration guards.

If a required integration or hosting check fails, leave live trading off and explain the specific blocker. Never place a real order as a connectivity test or silently upgrade a hosting plan.

## Verification scope and platform references

Reviewed December 11, 2026 against Cloudflare documentation, the pinned CLI and an explicitly approved new-account test deployment. Owner signup/verification and Wrangler authorization were completed privately; the agent deployed a separate Worker with SQLite on Workers Free and verified authenticated paused status. Wrangler automatically selected a package-derived subdomain during that test, so this guide now requires explicit approved-subdomain registration before deployment. The test used only control/agent settings, no provider or broker credentials. It does **not** establish hosted alert delivery, trading capacity or live readiness. `upload-secrets --confirm` sends secrets through private stdin; the separately documented empty test path uses `--agent-test`.

- [Wrangler authentication](https://developers.cloudflare.com/workers/wrangler/commands/general/): browser and device authorization still require the account owner.
- [Durable Objects setup](https://developers.cloudflare.com/durable-objects/get-started/): Wrangler deploys the Worker and configured Durable Object.
- [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/): secrets can be installed through Wrangler without manually editing dashboard fields.
- [workers.dev routing](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/): a custom domain is not required for initial setup. Cloudflare recommends a route or custom domain for production and describes workers.dev as intended for personal/hobby use. Verify actual signed provider delivery before relying on any chosen endpoint; platform filtering or account restrictions can block automated clients.

Do not promise that account creation alone guarantees unattended setup, that a free endpoint is suitable for live trading, or that all accounts avoid additional Cloudflare verification. The acceptance evidence is the member's actual deployment, authenticated API check and signed webhook test, followed by the independent live-activation review.

## Connect a phone agent before the final activation review

Once the member-owned runtime is deployed, follow [mobile agents](mobile-agents.md) to configure the optional MCP/OAuth connection on that same runtime. The public instructions website is not the connection endpoint. Obtain each agent service's exact callback, prepare the private owner key without reading it into agent output, and get member approval before uploading the additional settings. Setting/changing runtime secrets revokes activation and baseline proofs; finish webhook, baseline and preflight verification afterward.

The member signs in to their chosen agent, grants access and stores their owner key privately. Verify status and pause from the actual intended phone while trading remains paused. Agent/service plan limitations are real setup blockers, not a reason to expose unauthenticated controls. The dedicated review pages are hosted only in the member's runtime, with no publisher account, shared database or project-operated relay.

Member installations start in LIVE production mode with trading paused and disabled. Internal mock tests do not create a member simulation account. After the actual broker and alert API/signed webhook setup checks pass, the member's final settings review explicitly authorizes real trading. Activate that same installation; do not repeat setup or ask for a separate simulation-to-live conversion.
