# Universal Trade Agent

An independent, agent-operated trading automation framework for personal installations. Configure it through Codex or Claude Code and an authenticated CLI. There is no frontend, shared trading account, or paid LLM runtime dependency.

**Live broker routing is implemented for the Infolytics strategy: Tradier market orders and tastytrade step-down credit orders.** New installations start paused in simulation. A member selects LIVE mode, configures their own production account, passes current preflight checks, and explicitly approves activation. Editing `liveEnabled` is not an activation method.

**Independent project · No financial advice · Your installation, your decisions.** This project is not officially owned, operated, sponsored, or endorsed by strategy providers or brokers. We are not financial advisers. We provide code and instructions for your own agent to build upon; you control setup, hosting, credentials, configuration, and trading decisions. Use is at your own risk. Read [DISCLAIMER.md](DISCLAIMER.md). The project uses the [MIT License](LICENSE).

## Give this to your agent

Start a new chat in Codex desktop or Claude Code and paste the full [member setup prompt](docs/member-agent-prompt.txt). It asks the agent to create a dedicated installation folder, download this public repository, and guide you through setup. No repository invitation, GitHub token, fork, or new GitHub repository is needed.

The agent can create the folder when it has file and terminal access. Creating or attaching a project in the app depends on its available tools; if you need to select a folder or grant access yourself, the prompt tells the agent to walk you through that step. No original owner chats or private files are needed.

Setup should proceed one question at a time. After installation and practice checks, the agent should continue to the next member decision, such as selecting Tradier or tastytrade. Adding a sidebar project is optional when folder access already works. Passing practice checks does not mean live trading is configured or active; you still supply your own credentials, review settings and hosting, and explicitly approve activation.

For a technical walkthrough, use [live setup](docs/live-setup.md). The agent handles installation and commands; you supply your own credentials privately and approve your settings, hosting, and live activation.

## Verify locally

Use Node.js 22.23+ and Git:

```sh
npm ci
npm run validate
npm run test:runtime
npm run demo
npm run cli -- setup
npm run cli -- strategy-guide infolytics-overnight-v1
```

The tests and demo use synthetic evidence and mocked HTTP, including tests of the live request paths. They do not place broker orders. No member API key or broker credentials are included. Read [validation boundaries](docs/validation.md): the live paths have not been certified with an actual broker account or hosted production installation during development.

## Included

- Strategy registry with **Infolytics as the only implemented strategy**. Its settings, allocation, timing and execution policy are separate from the framework. Future strategies require their own tested adapters.
- Individual Infolytics API key, authenticated API checks, signed durable webhook receipt, baseline protection and notification-driven fetching.
- Tradier production market submission and cancellation; tastytrade production submission, native PUT replacement and cancellation. Explicit account validation, broker-listed instruments, fresh quotes, broker calendar and order previews.
- Durable allocation, source/expiration guards, immutable dispatch records, replacement lineage, actual fill normalization, unknown-outcome recovery and deadline cancellation.
- Member-controlled activation tied to a reviewed configuration. Pause preserves reconciliation/cancellation. Configuration or credential changes revoke activation.
- SQLite locally and SQLite-backed Cloudflare Durable Objects. Hosting preparation, private secret upload, encrypted full-state backup and empty-installation restore.
- No arbitrary-order API. No automatic early exits, rolls, stop-losses or take-profits. Filled reserves release only after expiration and two separate broker confirmations that the positions are absent; this is not a settlement/P&L calculation.

## Documentation

| Guide | Purpose |
|---|---|
| [Live setup](docs/live-setup.md) | Member-controlled path from installation to live activation |
| [Member agent prompt](docs/member-agent-prompt.txt) | Copy/paste instructions for a nontechnical member |
| [Basic setup](docs/setup.md) | Local service, secrets, configuration and commands |
| [Infolytics](docs/infolytics.md) | Allocation, timing, pricing and risk rules |
| [Provider contract](docs/provider-contract.md) | Authorized API and signed webhook protocol |
| [Brokers](docs/brokers.md) | Broker authentication, execution and recovery boundaries |
| [Deployment](docs/deployment.md) | Personal Worker, secrets and operating limits |
| [Operations](docs/operations.md) | Pause, recovery, backups, upgrades and removal |
| [Architecture](docs/architecture.md) | Modules, persistence and extension boundaries |
| [Validation](docs/validation.md) | Tests and external validation still required |
