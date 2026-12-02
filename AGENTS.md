# Agent operating instructions

This is Universal Trade Agent, an independent live-capable framework controlled through an authenticated CLI. Read README.md and DISCLAIMER.md first. Explain independence, no financial advice, and the user's responsibility for their own deployment and agent changes during setup.

## Boundaries

- Build live execution as explicitly requested by the owner. Development tests use simulation or mocked HTTP only; do not send real orders while building. New installations remain paused with live execution disabled until the member reviews and explicitly activates their own configuration. Never bypass activation or preflight checks to make a test pass.
- Work only in this repository. Other apps, provider infrastructure, chats and private owner files are not member dependencies.
- Infolytics is the only current strategy. Its settings and execution rules are strategy-specific: Tradier MARKET only; tastytrade LADDER only. Future strategies require their own approved, tested policies. Do not add placeholder strategies.
- Defaults: paused, zero SPX/RUT quantities, no account, unconfigured pricing/timing/risk. Do not choose live settings for a member.
- No arbitrary-order control tool, automatic exits, martingale, speculative rules, shared accounts or third-party messages.
- Never collect secrets in chat or command arguments. Use the CLI private prompt or the hosting platform's secure input. Never print tokens, provider response errors, or full account IDs in ordinary output.
- Never retrieve another person's keys. Do not send real orders for connectivity tests. Read-only connections still require the member to authorize their own integration setup.
- Webhook registration replaces an existing callback. Inspect first and preserve it unless the member explicitly authorizes replacement. No deployment, paid enrollment, publication or live activation is implied by local build work.
- Preserve persistent receipt, source and expiration guards during upgrades, broker changes and recovery. Never retry an uncertain money-moving POST.

## Commands

Use Node 22.23+. `npm ci`; `npm run validate`; `npm run test:runtime`; `npm run deploy:check`; `npm run demo`.

`npm run cli -- help` lists the interface. JSON output is always used and is suitable for an agent. `setup` creates private local configuration and a random control token. `serve` starts the local authenticated API, without a frontend. `status` returns the configuration revision required by mutations.

The `test:runtime` test starts local loopback services. `deploy:check` is a bundle/configuration dry run; it must never become an actual deploy during build verification.

## Development contract

Use strict validation, deterministic policies and atomic persistent claims. Persist exact arguments, hash, correlation, state and recovery task before network mutations. Keep all pending deadlines in the queue; one alarm wakes the earliest task. Test runtime transaction behavior, not just in-memory reasoning.

Simulation inputs, prices and calendars must be labeled synthetic. Keep unknown fill prices unknown. Do not report a preview or acknowledgement as a fill. Extend docs/validation.md when coverage or capabilities change, and give a truthful readiness report.

The owner selected the MIT License. Preserve LICENSE and the independent-project disclaimer. Do not change licensing without an explicit owner instruction.
