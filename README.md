# Universal Trade Agent

An independent, agent-operated trading automation framework. Configure your own installation through Codex or Claude Code and an authenticated CLI. There is no frontend, shared trading account, or paid LLM runtime dependency.

**This release is a simulation build. Live order submission, replacement, and cancellation are disabled in code.** No broker credentials are included. The local demo requires none.

**Independent project · No financial advice · Your installation, your decisions.** This project is not officially owned, operated, sponsored, or endorsed by the strategy providers or brokers whose integrations it supports. We are not financial advisers. We provide code and instructions for your own agent to build upon; you control setup, hosting, credentials, configuration, and trading decisions. Use is at your own risk. Read [DISCLAIMER.md](DISCLAIMER.md) before setup.

This is an independent open-source project under the [MIT License](LICENSE). The repository is [michaelarroz/trade](https://github.com/michaelarroz/trade).

## Start in simulation

Install Node.js 22.23 or later and Git, then open this repository in Codex or Claude Code:

```sh
npm ci
npm run validate
npm run demo
```

The demo uses a simulated clock and synthetic provider/broker evidence. It demonstrates signed webhook receipt, an authorized mock snapshot fetch, 8/8 → 4/4 allocation, durable claims, simulated fills, restart deduplication, and rejected unauthorized control access. A mock fill is not an actual broker fill. Unknown execution prices remain `null`.

Copy this prompt into your own agent:

> Read README.md, DISCLAIMER.md, AGENTS.md, docs/setup.md, and docs/validation.md in this repository. Help me configure my own Universal Trade Agent installation in simulation. Explain the disclaimer, supported capabilities, and remaining blockers. Ask which supported strategy and broker I want, then help me select my own account explicitly. For Infolytics, use its own strategySettings: independent SPX/RUT base quantities, matching-day allocation, Tradier market-only execution, or the tastytrade step-down credit ladder. Do not invent future strategies or apply Infolytics rules to them. Start with both quantities zero and live trading disabled. Collect any credentials through private terminal prompts, never this chat. Do not issue real orders, deploy, register or replace a webhook, publish, or enable paid hosting without my specific instruction. Show the exact configuration and readiness report. All setup instructions must come from this repository; do not request another person's chat, app, account, or files.

## What is included

- **Strategy registry:** `infolytics-overnight-v1` is the only supported strategy. Its allocation, timing, and execution rules live under `strategySettings`. Future strategies need separate policies, schemas, and tests.
- **Member onboarding:** `strategy-guide` supplies the selected strategy's repository-owned instructions. Infolytics members enter their own API key privately; `provider-check` authenticates its API description. The key supplies alert access, not broker credentials or member settings.
- **Durable coordinator:** SQLite locally, SQLite-backed Durable Objects on Workers. Transactional receipts, immutable allocations, cross-account/broker duplicate guards, persisted recovery tasks and replacement history.
- **Broker connections:** Tradier personal token and tastytrade personal OAuth, explicit account validation, read-only connection checks, preview/dry-run encoders, and synthetic execution. Real order mutations throw `LIVE_EXECUTION_COMPILED_OUT`.
- **Control:** configuration preview, strategy/broker selection, quantities, pause/resume, baseline, recovery, status, orders, fills, diagnostics, export, cancellation of simulated bot orders, upgrade and uninstall guidance. No generic arbitrary-order endpoint.
- **Validation:** deterministic tests, local workerd integration tests, build checks, secret scanning, and CI.

## Operation

```sh
npm run cli -- setup
npm run cli -- serve
```

In a second terminal:

```sh
npm run cli -- strategies
npm run cli -- status --json
npm run cli -- diagnostics
```

`serve` listens only on `127.0.0.1:8787`. Its private control token is generated in `.local/secrets.json`; the CLI reads it automatically. Keep that file out of chat and Git. The local server must remain running for local recovery. A chat subscription does not host a permanent service. The Cloudflare runtime uses durable alarms, but **cloud deployment is not yet validated or authorized**.

The default local server and Worker have no approved trading calendar, and cannot initiate entries from real feed data. Use `npm run demo` and the tests for executable simulation. This is an intentional readiness blocker, not an installation error to bypass.

## Documentation

| Document | Purpose |
|---|---|
| [Setup](docs/setup.md) | Member installation, private secrets, control commands, readiness |
| [Infolytics strategy](docs/infolytics.md) | Eligibility, allocation, execution, timing, risk and lifecycle |
| [Provider contract](docs/provider-contract.md) | Complete sanitized API and webhook protocol |
| [Brokers](docs/brokers.md) | Credential setup, connection behavior and limitations |
| [Architecture](docs/architecture.md) | Modules, transactions, strategy extension and state machine |
| [Operations](docs/operations.md) | Recovery, troubleshooting, upgrades and removal |
| [Deployment](docs/deployment.md) | Worker setup, constraints and resource estimate |
| [Validation](docs/validation.md) | Evidence, tested capabilities and remaining work |

There is no take-profit, stop-loss, roll, discretionary exit, or automated settlement feature. Pausing prevents new entries and repricing; it does not retract accepted orders or close positions.
