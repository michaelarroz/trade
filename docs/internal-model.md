# Internal mobile simulation model

This is a separate, working React interface and simulation backend for internal testing. It is not the public instructions website, the live Overnight Options engine or a released multi-strategy live trading dashboard. No broker connection, broker credentials, provider credentials or live activation path exists in this model. Its bundle includes no broker transport. It accepts synthetic events only and assumes an immediate full fill at the synthetic price. It does not model real market hours, fees, liquidity, slippage, partial fills or execution recovery.

It saves up to 30 declarative strategies and can evaluate several simultaneously. Supported examples are buy-only stocks, ETFs and long options with a fixed 100 multiplier. A rule matches an exact feed identifier, instrument and symbol; it uses an explicitly configured quantity and maximum purchase cost. No JavaScript, natural-language trading instructions or arbitrary orders are evaluated. Futures, crypto, shorting, spreads and exits are not implemented here. Existing Overnight Options execution remains in the separate runtime, with its original allocation and broker policies.

## Run locally

Use Node 22.23+. From a verified installation:

```sh
npm ci
npm run validate
npm run test:runtime
npm run lab:dev
```

Open `http://127.0.0.1:8790` and select **Open local simulation**. The server only binds loopback, checks the exact host and requires a matching Origin for session creation. It uses an in-memory random access key and a private `.local/simulation-lab.sqlite` database. It never reads `.local/secrets.json` or the live SQLite database. Restart preserves configurations and receipts but invalidates browser sessions. Any trusted program/user on your computer can access a loopback service; use synthetic data only. Stop with Ctrl-C.

The UI starts empty and paused. In Strategies, create your own practice rule or load the labeled synthetic examples. Examples have illustrative limits and quantities, stay disabled and are not financial recommendations. Review them, enable the desired rules, set a shared practice limit and resume practice. **Send synthetic alert** uses a clearly shown test price. Review Activity after each event; an accepted receipt can contain only blocked decisions or no matching rule.

The shared limit counts purchase cost, not portfolio margin or maximum possible loss for arbitrary derivatives. Reservations from simulated fills remain indefinitely. Removing or changing rules does not release them; there is no automatic exit or expiry settlement. For a fresh internal experiment use a separate test deployment/database, preserving the old evidence. Do not reset live trading storage.

## Agent configuration API

Only on the separate model origin:

- `GET /api/lab/schema`: authenticated configuration and event JSON schemas.
- `GET /api/lab/state`: authenticated configuration and last 100 receipts, plus total receipt count and reserved cents.
- `POST /api/lab/command`: `status`, `configure` or `event`. No live activation or arbitrary-order command exists.
- `POST /api/lab/login`: browser login with `{ "key": "PRIVATE_LAB_ACCESS_KEY" }` entered directly into the private model, never chat. Uses an HttpOnly, SameSite=Strict, Secure (HTTPS) cookie with an eight-hour lifetime. Origin matching protects mutations. Logout revokes the session. Key rotation invalidates old signatures. At most 20 recent active sessions are retained; login attempts are limited to 10/minute for the installation.
- `POST /api/lab/logout`: ends the browser session.
- `POST /api/lab/webhook`: optional signed synthetic input, described below.

Coding agents use `Authorization: Bearer LAB_ACCESS_KEY` from a private local file or secure environment, not command arguments. The API never returns this key. The local convenience session endpoint is not part of the Cloudflare Worker.

Read status before configuring. Submit `{ "command": "configure", "expectedRevision": CURRENT_REVISION, "config": REVIEWED_CONFIG }`. The configuration's own `revision` must also match. A conflicting update returns 409; reload and review rather than overwriting. The UI can export configurations and validate/import agent-generated JSON. Import replaces the entire saved rule list; it preserves receipts, source guards and reservations. Never include secrets.

Configuration requires `mode: "SIMULATION"`. New rules have zero quantity, no order limit and are disabled. Enabling requires explicit quantity and order limit. Resuming requires a shared limit. Concurrent events and matching rules share one atomic database transaction. Matching rules run in stable ID order; if capacity is insufficient, later rules are blocked. This is a deterministic test policy, not an investment allocation recommendation.

## Signed synthetic webhook

Configure a separate `LAB_WEBHOOK_SECRET` with at least 32 random characters. Send a JSON event to the private model's `/api/lab/webhook` with:

- `x-lab-timestamp`: current Unix milliseconds, within five minutes of receiver time.
- `x-lab-signature`: lowercase hexadecimal HMAC-SHA256 of `timestamp + "." + exact_raw_body`, keyed with the private webhook secret.

Event fields: `id`, `sourceTradeId`, `feed`, `synthetic: true`, `occurredAt`, `expiresAt`, `instrument`, `symbol`, `action: "BUY"`, `price`; options also require a future `expirationDate`. Read the authenticated schema for bounds. Events must be at most five minutes old, no more than 30 seconds in the future, and unexpired with a maximum five-minute lifetime. Option expiry is intentionally stricter than a live market calendar: it must be after the current UTC day.

IDs are scoped by feed. An exact duplicate returns the existing receipt without another simulated fill. Reusing an event ID with changed data returns 409. A consumed `sourceTradeId` cannot trade again under a new event ID, even after rule changes. Paused, disabled and unmatched alerts are consumed too; there is no historical backfill on resume. The database retains guards and stops accepting new receipts at 5,000. The Activity screen displays only the last 100. No periodic polling or scheduler is needed for these immediate synthetic fills. The live engine still needs durable timers for pending orders.

This webhook is deliberately different from the real Overnight Options notification contract. Do not register it with a real alert provider. An arbitrary provider needs an explicitly tested adapter before integration.

## Separate Cloudflare internal deployment

No deployment is performed by the build. Review `wrangler.lab.jsonc`; it creates a distinct Worker and SQLite Durable Object class, not the personal live coordinator. Never point it at production storage or upload broker credentials.

1. Run `npm run lab:deploy:check`. The UI is built into `dist/lab-ui`; only that directory is served as static assets. The worker bundle stays outside it. Review [Cloudflare static asset routing](https://developers.cloudflare.com/workers/static-assets/binding/); this template runs the Worker first to apply security headers, and all API traffic reaches authenticated code.
2. Prepare a **separate** private configuration based on the lab template, with a unique chosen Worker name, the intended Cloudflare account, and `workers_dev: true` or an explicitly chosen HTTPS route. Resolve `main` and the assets directory correctly if moving the file into `.local`. Keep the LAB binding, SQLite migration and observability-off setting. Do not reuse `.local/worker.json`, which belongs to the live runtime.
3. Authenticate your own Cloudflare account, run a dry run against the exact prepared file, and review limits. Obtain explicit deployment approval before creating resources. Static asset requests normally have separate free billing, but `run_worker_first` invokes Worker code for these requests and consumes Worker request/CPU quotas. See [Cloudflare billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/).
4. Deploy the reviewed lab configuration. With no access key, the API returns 503 and cannot be used. Set `LAB_ACCESS_KEY` and optionally `LAB_WEBHOOK_SECRET` through `wrangler secret put NAME --config YOUR_LAB_CONFIG`, entering each value privately when prompted. Never append the value to a command or use a real broker key. Generate independent random keys of at least 32 characters and store them in your password manager.
5. Verify HTTPS, unauthenticated API denial, sign-in, logout, revisions, signed synthetic delivery, restart persistence and simultaneous-limit behavior on this actual deployment. Do not claim this verification from a local test. For internal-only access, additionally restrict the lab host with your organization's access controls before sharing it; never link the test host from the public instructions website.

The lab owner controls its synthetic configurations and database. It is not a centrally hosted member service. No automatic cloud cost, resource creation or live trading is authorized by these instructions.

## Before any future live multi-strategy release

Implement broker-specific instrument validation, previews, account permissions, market calendars, cross-strategy reservations and order lifecycle/recovery for each instrument. Preserve persistent claims before all money-moving operations. Require review and activation per exact configuration and never retry an uncertain submission blindly. The internal model's simulated purchase-cost check does not replace these requirements. The existing Overnight Options live engine is not changed by a model configuration.
