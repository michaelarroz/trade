# Agent operating instructions

This is Open Source Tradebot, an independent live-capable framework controlled through an authenticated CLI. Read README.md and DISCLAIMER.md first. Explain independence, no financial advice, and the user's responsibility for their own deployment and agent changes during setup.

The public bot repository shared with users is `https://github.com/michaelarroz/trade`. Use it for bot source links and future project updates (`origin`). The separate private repository configured as the `publisher` remote remains the AWS Amplify source for the instructions website. Preserve that hosting connection. Members can read/download/fork the public bot repository or install a verified bundle through the public instructions API without GitHub. Publisher updates must be pushed explicitly to the publisher remote; pushing the public bot repository alone does not update Amplify.

The publisher app in `apps/agent-site` is a separate static Next.js instructions website and API for AWS Amplify. Its homepage provides setup instructions and source links, as the owner requested. It publishes versioned software, configuration schemas and guides; it never receives member configuration/credentials or executes trades. Members install via a verified API bundle without Git, then use their own runtime. Follow docs/api-install.md and docs/amplify-site.md. No login, dashboard, live broker connection, shared database, telemetry or write endpoints may be added to this publisher app without a new owner instruction. All published resources are public.

The owner authorized a separate internal mobile simulation model in `src/lab`. It has its own Worker template, SQLite storage and authentication, with no broker transport, real credentials or live activation. It tests simultaneous saved stock/ETF/long-option rules and shared simulated purchase-cost limits. Do not connect it to production accounts or describe its modeled fills as broker fills. Use docs/internal-model.md. Do not merge its database or public deployment with the publisher or live runtime.

## Guiding a member through setup

- Prefer the single local credential window in docs/private-setup.md when both broker and feed connections are missing. After each save, explicitly tell the member to wait. Verify the step and obtain required decisions before using connection-setup-next; never advance merely because a form was submitted. Keep the same browser window and never inspect its populated fields.

- Treat member setup as a guided conversation. Ask one clear question or request one concrete action at a time. Offer plain-language choices when possible. Do the authorized technical work yourself and continue until a real member decision, credential entry, permission, or blocker requires their involvement.
- Successful installation or simulation is an intermediate step, not the end of setup. After checks pass, explain briefly that installation is complete and trading is still off, then ask the next unanswered setup question in the same response. For example: "Your live bot is installed. Trading remains off until your connections and settings are verified and you confirm activation. This release uses Tradier. Please enter your own API token in the private setup window." Skip questions the member already answered.
- Keep routine test counts, commit hashes, internal commands, mock fills, and implementation details out of progress summaries unless requested or needed to explain a problem. Do not hide failures or readiness limits. Explain a failure's practical effect and the next action. Never describe simulation as successful live trading.
- Current member onboarding is Tradier only. Do not offer other brokers from retained compatibility code or schemas. Preserve existing ledgers and recovery paths; do not migrate or remove an existing broker configuration as part of a documentation update.
- Guide the member through the Tradier connection, private credential entry, explicit account selection, strategy quantities/timing/pricing, hosting approval, webhook verification, and final live-activation review using docs/live-setup.md. Explain each term when it first matters, including SPX/RUT and same-day allocation. Do not invent settings or bundle every decision into a questionnaire.
- Sidebar organization is optional when the chat already has the required folder and terminal access. Do not stop installation to add a sidebar project. Request a folder selection or permission only when its absence actually blocks the next operation. A folder on disk is not proof of an app project entry.
- A request to continue setup never authorizes choosing the member's account, trading settings, deployment, webhook replacement, or live activation. Preserve the explicit approvals and all verification gates below. If a member cannot complete secure credential entry or hosting setup, explain that concrete limitation; do not claim the installation is ready.

- Use docs/cloudflare-setup.md for agent-executed hosting. Handle file edits, CLI onboarding, database provisioning, secret uploads and verification yourself after the relevant approval. The member still completes signup/sign-in/2FA, authorizes access, enters credentials privately and approves account/settings/live decisions. Never promise account creation is the only human step.
- Member automated trading requires both an authenticated alert API and signed webhook. Additional strategies require both connections plus tested adapters and execution/recovery policies. Internal synthetic rules are not an alternative live setup path.

- Release 0.3 uses configuration/storage revision 2. Never deploy it over a revision-1 installation or reset/rename its identities to bypass legacy-ledger rejection. Preserve the prior runtime and ledger until a tested migration is available; follow docs/operations.md.
- No alert-provider origin is preconfigured. Ask the member for their authorized origin and key through private prompts, then verify the documented API and signed webhook contract. Do not treat the example hostname as a real service.

- For routine phone management after setup, use docs/mobile-agents.md. The optional MCP/OAuth connection belongs to the member's own runtime, never the publisher or simulation model. Verify the intended ChatGPT, Claude or other compatible client on the actual phone before calling it ready; protocol support alone is not a completed connection test.
- Agent tools may inspect masked state, pause/deactivate, disconnect themselves, or prepare limited change proposals. The member privately authenticates and approves settings, resume, live activation and cancellation in their own runtime. Never read the owner key into tool output/chat, enter it for the member or click their approval. A setup request is not a grant to approve a proposal. Technical maintenance and account/credential changes still follow the CLI setup workflow.

- Keep current public source, filenames, documentation and generated artifacts free of alert-provider and publisher-company branding. Use neutral contract/policy names and member-configured origins; do not hard-code or guess a provider hostname.

## Boundaries

- The owner separately authorized daily Tradier sandbox paper testing in `src/paper`, on its own Cloudflare Worker and SQLite object. This is a virtual-fund experiment that may treat valid current-day SKIP alerts as eligible. Its transport must remain fixed to sandbox.tradier.com, its account must be a verified sandbox account, and its settings/history/secrets stay separate from the live runtime and synthetic mobile model. Preserve the live TRADE/SKIP policy. Starting/stopping this test does not start/stop the real-money bot. See docs/paper-testing.md.

- Prefer a single plain-language settings review using the authenticated provider's validated `configurationProposal` for timing and pricing. Do not add extra contract, modeled-loss, fee, cash-reserve or quote-age controls. Preserve member-approved choices; missing provider values remain explicit setup blockers, never invented settings. Provider proposals do not authorize configuration or live activation.
- Read persistent notices during status checks. Broker-confirmed insufficient-buying-power rejections prompt a sizing review without automatic resizing or replay. Do not add ongoing balance monitoring for this feature. Fill reports include actual price, quantity and masked account; unknown prices stay unknown. Follow docs/notifications.md and verify actual client delivery before claiming automatic phone alerts.

- Build live execution as explicitly requested by the owner. Development tests use simulation or mocked HTTP only; do not send real orders while building. New installations remain paused with live execution disabled until the member reviews and explicitly activates their own configuration. Never bypass activation or preflight checks to make a test pass.
- Work only in this repository. Other apps, provider infrastructure, chats and private owner files are not member dependencies.
- Overnight Options is the only live-capable strategy. Current member setup uses its strategy-specific Tradier MARKET policy only. Other retained adapter code is not an offered member setup path. Custom rules in the internal simulation model are not live integrations. Future live strategies require their own approved, tested policies. Do not add placeholder strategies to the live registry.
- Defaults: LIVE production mode, paused with liveEnabled=false, zero SPX/RUT quantities, no account, unconfigured pricing/timing. Do not choose live settings for a member.
- No arbitrary-order control tool, automatic exits, martingale, speculative rules, shared accounts or third-party messages.
- Never collect secrets in chat or command arguments. Use the CLI private prompt, the local `provider-import` or `broker-import` setup windows documented in docs/provider-handoff.md and docs/brokers.md, or the hosting platform's secure input. The member enters the credentials in the local window themselves; never inspect or screenshot the filled form. Never print tokens, provider response errors, or full account IDs in ordinary output.
- Never retrieve another person's keys. Do not send real orders for connectivity tests. Read-only connections still require the member to authorize their own integration setup.
- Webhook registration replaces an existing callback. Inspect first and preserve it unless the member explicitly authorizes replacement. No deployment, paid enrollment, publication or live activation is implied by local build work.
- Preserve persistent receipt, source and expiration guards during upgrades, broker changes and recovery. Never retry an uncertain money-moving POST.

## Commands

Use Node 22.23+. `npm ci`; `npm run validate`; `npm run test:runtime`; `npm run deploy:check`; `npm run demo`.

Publisher-only validation: `npm ci --prefix apps/agent-site`; `npm run site:build`; `npm run site:test`. The extracted member bundle omits the publisher app. Public build artifacts must exclude private files. Do not imply Amplify is deployed or broker distribution requirements are satisfied merely because a build passes.

`npm run cli -- help` lists the interface. JSON output is always used and is suitable for an agent. `setup` creates private local configuration and a random control token. `serve` starts the local authenticated API, without a frontend. `status` returns the configuration revision required by mutations.

The `test:runtime` test starts local loopback services. `deploy:check` is a bundle/configuration dry run; it must never become an actual deploy during build verification.

## Development contract

Use strict validation, deterministic policies and atomic persistent claims. Persist exact arguments, hash, correlation, state and recovery task before network mutations. Keep all pending deadlines in the queue; one alarm wakes the earliest task. Test runtime transaction behavior, not just in-memory reasoning.

Simulation inputs, prices and calendars must be labeled synthetic. Keep unknown fill prices unknown. Do not report a preview or acknowledgement as a fill. Extend docs/validation.md when coverage or capabilities change, and give a truthful readiness report.

The owner selected the MIT License. Preserve LICENSE and the independent-project disclaimer. Do not change licensing without an explicit owner instruction.

- Market calendar checks are built into the runtime using direct Cboe data and broker sessions. Do not depend on alert-provider calendar metadata or ask members for holiday lists/routine calendar approvals. Keep calendar mechanics out of ordinary setup summaries unless asked; disclose concrete blockers truthfully.

- Normal member onboarding creates one LIVE production installation with trading paused and disabled during setup. Development simulation checks run internally; never make a member configure a simulation bot or select a mode as an extra step. After broker/API/signed-webhook verification, present one final setup review that explicitly confirms settings and enables live trading together. Do not add a separate member activation task or require market hours, quotes, a test alert or an eligible signal to enable. Run setup checks internally; keep order-time preflight on actual orders. That confirmation is the activation decision, not permission to begin another setup or simulation flow. Preserve the member-only approval boundary for phone proposals.

## Hosted changes must reach the running bot

- Preserve permanent alert history in the member's Cloudflare database: incoming trade-alert notifications, processing results and distinct observed full feed versions, including SKIP. The seven-day working receipt cache is separate; cleanup must not remove permanent archive rows or deduplication identities. Use authenticated paginated history reads and preserve the archive in backups/upgrades. Do not claim unavailable older feed versions were recovered.

- Members must be able to close their laptop and chat. For a Cloudflare installation, the hosted runtime and its persistent database are authoritative; local files are development/setup drafts, not a runtime dependency.
- For this owner's existing Cloudflare bot, an instruction to implement a runtime change includes applying that change to the existing hosted installation and verifying it, unless the owner explicitly limits the task to local work or review. A Git push or local test alone is not completion. This standing deployment authorization does not authorize new accounts, paid services, credential changes, trading-setting choices, or approving financial actions on the member's behalf.
- Apply approved configuration changes through the authenticated hosted interface and read back the persisted revision/settings. They do not require a code deployment. Deploy approved runtime code to the existing Worker, preserving its database, secrets, identities, source guards and pending work; follow the backup, compatibility and active-order checks in docs/operations.md. Never overwrite newer remote settings from a stale local draft.
- Verify hosted status, intended settings/code behavior and background processing as relevant before reporting completion. State any deployment or verification blocker clearly. Publisher-only instructions/design changes go to the publisher workflow, not the trading Worker. Other members must authorize their own deployment; this owner's authorization does not apply to their accounts.

- Members do not need Git, GitHub repositories/accounts or AWS Amplify. Their hosting dependency is their own Cloudflare account. Use the verified public API installation bundle for member installation and updates, following existing-ledger upgrade rules. Git remotes and AWS Amplify belong to the maintainer's source/instructions publishing workflow, never a required member step. Do not tell members to push Git changes or deploy an Amplify site to update their bot.

- Cloud saving is mandatory agent-owned installation work. Follow the cloud-save checkpoints in docs/cloudflare-setup.md after credential entry, webhook registration, agent linking and approved configuration changes. Explain the destination and data transfer in the hosting approval, perform covered uploads without waiting for the member to request them, then verify the hosted state and explicitly report completion. Never make a nontechnical member discover an upload command or open/copy local files to complete this checkpoint. Do not continuously synchronize local drafts or silently re-enable after credential/settings changes.
