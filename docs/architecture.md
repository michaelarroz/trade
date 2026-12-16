# Architecture and extension

The CLI helps an agent operate deterministic code. No frontend or online LLM inference is required for execution or recovery. Every installation has one member, persistent state, provider credentials and broker connection.

The separate publisher app at `apps/agent-site` is a static React/Next.js instructions API for AWS Amplify. Its homepage contains instructions and source links. It distributes versioned schemas, instructions and a checksum-verified installation bundle without requiring member Git access. It imports validators only during build and has no deployed trading runtime, database, broker credentials or member configuration endpoints. Agents apply settings directly to member-owned installations. See [API installation](api-install.md) and [publisher deployment](amplify-site.md).

The internal model in `src/lab` is a third, isolated surface: a React mobile interface and simulation-only Worker/SQLite service. It uses a separate `SimulationLabObject`, separate access/signing keys, separate database and `wrangler.lab.jsonc`. Neither the publisher nor the live coordinator routes to its API. Its validated declarative rules and atomic simulated purchase reservations are not live broker risk models. No model configuration can activate or mutate the Overnight Options runtime. See [internal model](internal-model.md).

| Layer | Files | Responsibility |
|---|---|---|
| Provider | `src/providers/alert-api.ts` | Authorized snapshots, durable rate reservation, raw-body signature verification |
| Strategy | `src/strategies/registry.ts`, `alert-api.ts`, `overnight-settings.ts` | Selection, pair eligibility, sizing, timing, pricing and risk policy |
| Broker | `src/brokers/` | Read-only transport, live adapters with durable dispatch gates, and separately labeled simulation |
| Coordinator | `src/coordinator.ts` | Frozen plans, claims, state, task queue, reconciliation and replacement lineage |
| Storage | `src/storage.ts`, `src/runtime/local-store.ts` | Atomic persistence and earliest-task alarm scheduling |
| Control | `src/control.ts`, `src/cli.ts` | Narrow authenticated commands, configuration revisions and redacted output |
| Platform | `src/runtime/worker.ts` | Single personal Durable Object, HTTP routing and alarm wake-ups |

## Strategy-specific settings

The config selects `strategy`, then places policy in `strategySettings`. For Overnight Options those are SPX/RUT quantities, supported level range, pricing and timing. Current member setup offers Tradier market-only execution. Retained alternate-adapter code and schema identifiers support development/compatibility and are not an offered onboarding path. Never remove recovery code or alter an existing ledger merely to narrow new-installation instructions. The registry owns execution policies. They are not an assertion about every broker API or every future strategy.

The initial coordinator's plan/alert types are specialized for the only implemented strategy. Extending the registry alone is insufficient to add a strategy: add the new provider and policy, extend the discriminated configuration and intent types, inject its calendar/execution rules, update control/documentation and test its full recovery lifecycle. Preserve explicit provider/strategy namespaces. Do not silently reuse Overnight Options's two-index split, four-leg order shape, timing, pricing or guards for another strategy. Add no selector entry before its adapter works.

## Durable state

Local storage uses SQLite with a primary-key key/value table, immediate transactions and serialized callbacks. The Worker uses Durable Object transactional storage APIs on a **SQLite-backed namespace**. Each atomic callback schedules the earliest remaining task's alarm in the same transaction. Network I/O is always outside transactions.

Keys hold configuration and revision, feed rate reservations, baseline markers, immutable pair plans, strategy/index/expiration guards, provider/source guards, receipts, intents, mutation argument hashes, simulator order evidence, pending tasks and dead letters. Source IDs are opaque. Intent IDs include strategy, broker, environment, account, index and expiration. Additional guards omit broker/account so switching cannot replay a consumed trade.

Persist `CLAIMED` → `SUBMITTING` plus recovery and cancellation tasks before submit. A response loss yields `UNKNOWN`; a process crash while `SUBMITTING` is equally uncertain. There is no automatic resubmit path. Read history/status, match stable correlation and retain unknown state if evidence is absent or ambiguous. A rejected/canceled/expired/filled order is distinct from acknowledgement. Partial fills retain quantities and actual prices; unknown prices stay null.

Before replacing, reconcile every known order, calculate remaining quantity, reauthorize the provider, validate fresh preflight/preview evidence, then persist replacement arguments/hash/correlation and `UNKNOWN`. Recovery can attach a newly visible replacement. A new order never receives the full original quantity after partial execution.

## Tasks and alarms

Tasks are keyed by kind/intent, with due time, creation time, attempt count and a two-minute work lease. One alarm wakes the earliest task; it does not represent only the latest scheduled operation. Receipt and task creation are atomic before HTTP acknowledgement. Every transition that can need recovery persists its next task before a mutation. Leases make interrupted jobs eligible again; compare-and-set intent state prevents repeated submission.

Signals coalesce into a single pending task and authorized fetch. Missing counterparts and transient access failures have bounded retries, never perpetual polling. Broker reads and deadline cancellation are separate tasks that continue during a pause. The scheduler checks the current clock on each action. Rate-limit waits can delay ladder cadence.

The runtime test uses workerd and persisted SQLite to check concurrent configuration transactions, durable receipts across restart, signed duplicate responses and automatic alarms. The coordinator's full order/replacement fault matrix runs on local SQLite with a deterministic mock broker. Neither proves real network/broker behavior.

## Interface and security

`POST /control` requires a private random Bearer control token; unknown commands/fields are rejected. There is no arbitrary URL, SQL, shell, position-close or general order endpoint. Webhooks require their own HMAC signing secret and cannot call control operations. Errors use fixed diagnostic codes; raw responses, tokens and credentials are not logged. Output masks account IDs and substitutes opaque intent identifiers.

Export is an inspection artifact, not a full restore archive: it intentionally omits internal source/expiration guards and secrets. Preserve the complete durable database for recovery. Receipt pruning never deletes trade guards. Production log/export retention, backup/restore tooling and workload measurements must be validated before any live release.

## Live routing and activation

`runtime/engine.ts` creates a broker for each intent’s frozen mode/account. Live reads and mutations use `brokers/live.ts`; transport helpers alone are not an order-control API. `prepare-live` checks current provider and broker connections, baseline and signed webhook proof, then issues a short-lived proposal bound to the configuration revision/hash. `activate-live` requires the exact proposal and explicit confirmation. New submissions/replacements additionally require a matching persisted intent and activation grant at the transport boundary. An immutable dispatch marker precedes every money-moving POST/PUT, and is never reused.

Native tastytrade replacements preserve the broker’s original external identifier and use parent/replacement IDs for recovery. Internal mutation correlations remain unique. A partial fill stops live repricing. Terminal results require stable repeated reads before their state releases working-order reserves. Known bot-owned cancellations remain possible after pause/deactivation or a failed status read. Unknown POST results never authorize resubmission.

LIVE configuration changes revoke grants. Broker/account/mode switches are refused while unresolved orders or unclosed live positions remain. Runtime credential changes revoke activation and baseline/test proofs. OAuth refresh rotation is encrypted with AES-GCM before persistence; control-token changes require supplying valid original credentials again.

## Optional member-owned agent connection

`src/agent/http.ts` adds stateless Streamable HTTP MCP at `/mcp` and an equivalent narrow tool interface at `/agent/api`, on the personal runtime only. Public metadata exposes tool definitions, OpenAPI and OAuth discovery, never member state. All private tools require resource-bound OAuth access tokens. Exact owner-allowlisted HTTPS callbacks gate DCR; S256 PKCE, single-use authorization codes, expiring access, refresh rotation and revocation protect connections. The owner key is separate from the CLI control token and broker credentials.

Agent tools can read state, pause/deactivate or disconnect their own grant. Other supported mutations produce ten-minute proposals. Member-only responsive HTML review pages first authenticate the owner, then show the exact configuration and action for confirmation. Same-origin POST checks, browser-bound one-use nonces, masked output and no-store/no-referrer/CSP headers apply. Confirmation claims a proposal durably before applying it, checks configuration revision, and preserves the coordinator's validation/activation/recovery gates. A claimed proposal is never retried automatically. The agent cannot approve it.

Connector records use `agent:` hashed keys in the personal database, expire, and are bounded/pruned on writes. They are excluded from backup and restore; they cannot replace ledger guards. No extra shared service or LLM inference is added to execution. The public publisher and simulation model remain separate. See [mobile agent setup](mobile-agents.md) for client limitations and the required real-device acceptance check.
