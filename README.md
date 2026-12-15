# Open Source Tradebot

An independent, agent-operated trading automation framework for personal installations. Initial setup uses a coding agent and an authenticated CLI. After setup, connect a compatible phone agent directly to your own runtime through optional MCP/OAuth or the documented HTTP tool interface for routine management. A separate React/Next.js publisher app provides public installation and configuration resources for agents, with a readable setup guide and source links. A separate mobile simulation model supports internal testing. There is no shared trading account or paid LLM runtime dependency.

**Current member setup supports Tradier only, using four-leg market orders for Overnight Options.** Strategy signals come from the external API and signed webhook the member chooses and connects; no alert provider is bundled or endorsed. New installations start in LIVE production mode with trading paused and disabled. The member connects their own account and alert API/webhook, reviews their settings after connection checks pass, and explicitly enables live trading in that same installation. Editing `liveEnabled` is not an activation method.

**Independent project · No financial advice · Your installation, your decisions.** This project is not officially owned, operated, sponsored, or endorsed by strategy providers or brokers. We are not financial advisers. We provide code and instructions for your own agent to build upon; you control setup, hosting, credentials, configuration, and trading decisions. Use is at your own risk. Read [DISCLAIMER.md](DISCLAIMER.md). The project uses the [MIT License](LICENSE).

**Alert connections required:** automated trading uses both an authenticated alert API and a signed webhook. Every additional strategy requires both connections and an implemented, tested adapter; a URL or API key alone does not establish support.

## Repositories

The public bot project is [michaelarroz/trade](https://github.com/michaelarroz/trade). Anyone can read, download or fork it; changes to the original repository require maintainer permission. The private publisher repository supplies the instructions website hosted on AWS Amplify. Only its static website output is deployed; members run their own trading runtime.

**Release 0.3 uses configuration/storage revision 2.** It is not an in-place upgrade for older installations. Keep existing runtimes and ledgers intact; read [upgrade boundaries](docs/operations.md) before changing an existing bot. No provider address is preconfigured.

## Give this to your agent

Give your agent the publisher's deployed site URL and the full [member setup prompt](docs/member-agent-prompt.txt). The agent reads `/llms.txt` and `/api/v1/manifest.json`, pins a release, verifies its installer and downloads the complete application through the API. It creates a dedicated installation folder and guides setup. Members do not need Git, GitHub access, a fork or a repository clone. See [API installation](docs/api-install.md). No production instructions-site URL is assumed by this repository.

The agent can create the folder when it has file and terminal access. Creating or attaching a project in the app depends on its available tools; if you need to select a folder or grant access yourself, the prompt tells the agent to walk you through that step. No original owner chats or private files are needed.

Setup should proceed one question at a time. After installation and practice checks, the agent should continue to the next member decision, such as privately connecting their Tradier account. Adding a sidebar project is optional when folder access already works. Passing practice checks does not mean live trading is configured or active; you still supply your own credentials, review settings and hosting, and explicitly approve activation.

Initial broker and alert-feed credentials can be entered in [one private local setup window](docs/private-setup.md). The member saves each step and waits while the setup agent checks it, then continues in the same tab. Credentials are never pasted into chat.

For a technical walkthrough, use [live setup](docs/live-setup.md). The agent handles installation and commands; you supply your own credentials privately and approve your settings, hosting, and live activation.

## Publish the agent instructions site

The Next.js app at `apps/agent-site` is ready to build as a static AWS Amplify deployment. Use `npm ci`, `npm ci --prefix apps/agent-site`, `npm run site:build`, and `npm run site:test`. The root `amplify.yml` publishes only `apps/agent-site/out`. Follow [Amplify setup](docs/amplify-site.md) for static hosting, headers, endpoint verification and the member handoff prompt. Actual AWS deployment requires the owner's account and approval.

The public site distributes instructions, schemas and a versioned installation bundle. It has no broker credentials, member database, live alert receiver, trading runtime or configuration-write API. Members' agents configure their separate installations directly. The publisher homepage contains instructions and source links; its static resources remain publicly readable. Hosting providers may retain request metadata.

## Internal working model

Run `npm run lab:dev` and open `http://127.0.0.1:8790` to test the separate mobile simulation interface. It saves multiple stock/ETF/long-option rules, processes synthetic webhook events, enforces shared simulated limits and keeps durable receipts. It uses its own SQLite database and has no broker transport or live activation. The examples are synthetic, not recommendations. Read [internal model](docs/internal-model.md) for its API, limitations and separate Cloudflare deployment procedure.

This is not a released multi-strategy live dashboard. The live-capable Overnight Options runtime retains its broker-specific policies and has a separate optional agent connection for phone management; it does not use the model's UI or database. Additional live strategies and instruments require further broker lifecycle and shared-account risk work. No live orders or cloud deployment are part of local model testing.

## Phone management through your own agent

Follow [mobile agent setup](docs/mobile-agents.md) to connect ChatGPT, Claude or another compatible agent to your own HTTPS runtime. The standards-based connection supports status, recorded orders/fills, pause, deactivation, disconnect, and proposals for settings, resume, activation or bot-owned cancellation. Sensitive changes require the member to authenticate and approve on their own phone; an agent cannot approve its own proposal. No broker keys or administrator control token are supplied to the connected agent.

This connection is off until configured. Account setup, credential changes, deployments and upgrades still require the authorized technical setup process. ChatGPT web linking and an owner-reported phone status/pause check have been verified for one installation; Claude remains unverified. Each intended mobile client must be checked before handoff. Compatibility with every plan or phone app is not guaranteed. The public instructions website remains read-only.

## Verify locally

Use Node.js 22.23+ from a source checkout or verified API installation:

```sh
npm ci
npm run validate
npm run test:runtime
npm run demo
npm run cli -- setup
npm run cli -- strategy-guide overnight-condor-v1
```

The tests and demo use synthetic evidence and mocked HTTP, including tests of the live request paths. They do not place broker orders. No member API key or broker credentials are included. A separately authorized Cloudflare installation has completed actual Tradier sandbox fills, and ChatGPT web linking plus an owner-reported phone status/pause check worked. These results do not establish real-money execution quality, certify every account, or verify Claude. Read [validation boundaries](docs/validation.md).

## Included

- Strategy registry with **Overnight Options as the only implemented strategy**. Its settings, allocation, timing and execution policy are separate from the framework. Future strategies require their own tested adapters.
- User-configured provider origin and individual alert API key, authenticated API checks, signed durable webhook receipt, baseline protection and notification-driven fetching.
- Permanent incoming alert history, including SKIP and distinct full feed versions observed by the bot, with authenticated paginated reads in the member's own runtime.
- Tradier production market submission and cancellation. Explicit account validation, broker-listed instruments, real-time quote evidence, broker calendar and order previews.
- Durable allocation, source/expiration guards, immutable dispatch records, replacement lineage, actual fill normalization, unknown-outcome recovery and deadline cancellation.
- Member-controlled activation tied to a reviewed configuration. Pause preserves reconciliation/cancellation. Configuration or credential changes revoke activation.
- SQLite locally and SQLite-backed Cloudflare Durable Objects. Hosting preparation, private secret upload, encrypted full-state backup and empty-installation restore.
- No arbitrary-order API. No automatic early exits, rolls, stop-losses or take-profits. Filled reserves release only after expiration and two separate broker confirmations that the positions are absent; this is not a settlement/P&L calculation.

## Documentation

| Guide | Purpose |
|---|---|
| [API installation](docs/api-install.md) | Agent setup without Git or GitHub |
| [Amplify instructions site](docs/amplify-site.md) | Publish the Next.js instructions website and static API |
| [Member setup overview](docs/member-start.md) | What the agent handles, what the member approves, and when setup is complete |
| [Live setup](docs/live-setup.md) | Member-controlled path from installation to live activation |
| [Member agent prompt](docs/member-agent-prompt.txt) | Copy/paste instructions for a nontechnical member |
| [Basic setup](docs/setup.md) | Local service, secrets, configuration and commands |
| [Overnight Options](docs/overnight-options.md) | Allocation, timing, pricing and execution rules |
| [Provider contract](docs/provider-contract.md) | Authorized API and signed webhook protocol |
| [Brokers](docs/brokers.md) | Broker authentication, execution and recovery boundaries |
| [Deployment](docs/deployment.md) | Personal Worker, secrets and operating limits |
| [Cloudflare walkthrough](docs/cloudflare-setup.md) | Complete member-owned setup sequence, from download to verification |
| [Optional paper testing](docs/paper-testing.md) | Separate virtual-fund Tradier sandbox experiment; not a required onboarding step |
| [Internal model](docs/internal-model.md) | Separate mobile simulation, saved rules and signed synthetic webhooks |
| [Mobile agents](docs/mobile-agents.md) | Connect a phone agent to the member runtime, private approvals and compatibility checks |
| [Trade notices](docs/notifications.md) | Recorded fills, buying-power blocks, masked accounts and agent delivery limits |
| [Operations](docs/operations.md) | Pause, recovery, backups, upgrades and removal |
| [Architecture](docs/architecture.md) | Modules, persistence and extension boundaries |
| [Validation](docs/validation.md) | Tests and external validation still required |
