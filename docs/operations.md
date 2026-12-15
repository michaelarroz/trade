# Operations, recovery and troubleshooting

Start with `status`, `diagnostics`, `working-orders` and `fills`. Each fill explicitly identifies whether it is simulated; live reports use broker execution quantities/prices. Missing prices remain null. `latest-alerts` is a saved display snapshot, never current authorization for an order. `connections` checks the draft broker configuration read-only; it cannot enable trading.

## Cloudflare is the running installation

Members need no Git/GitHub account or AWS Amplify deployment. Their agent obtains verified software from the public instructions API; repository and instructions-site publishing belong to the maintainer. For a hosted bot, settings, trading records, alert handling and background timers live in the member's Cloudflare account. The member's laptop and chat may be closed. A local configuration edit or Git push does not update that installation.

Apply member-approved settings through the authenticated hosted API or private phone review, then read back the saved revision and values. No Worker redeployment is needed for a settings-only change. For authorized code changes, follow the upgrade checks below, deploy to the existing Worker without changing its storage identity or overwriting its secrets, and verify the running behavior and activation state. Read current hosted state first; local drafts can be stale. Report incomplete deployment or verification rather than calling local work complete. The publisher website remains a separate instructions-only deployment.

## Release 0.3 compatibility boundary

This release uses configuration/storage revision 2 and neutral strategy/provider identities. It does not migrate revision-1 installations. The runtime refuses older configurations, storage schemas, saved intents and guard namespaces rather than abandoning their duplicate protection. Backups retain their original identities; legacy backups cannot be restored into this version.

For an existing installation, keep its currently installed version and complete ledger intact, preserve backups, and reconcile outstanding orders with that version. Do not deploy this release over it, edit schema/strategy values to bypass rejection, reset its database, or run a new bot beside it on the same account to bypass the boundary. A tested, separately reviewed migration is required before such an upgrade. New installations start paused, require a privately supplied provider origin and key, and need the normal API/webhook verification and explicit activation.

## Pause, cancel and recover

`pause` stops new submissions and repricing. It does not reverse accepted orders, cancel every order, or close positions. Already-approved deadline cancellation and reconciliation continue. A zero quantity affects future unclaimed allocations only.

For a bot-owned order cancellation, display the order first and use its opaque intent ID with `cancel`. That queues work; confirm terminal status afterward. Only known bot-owned orders are eligible. There is no command to close filled positions or touch manual orders.

After an outage run `recover`. It queues one latest authorized snapshot fetch and saved-order reconciliation. Run the local server for local tasks to execute; a deployed Worker uses durable alarms. An existing baseline and saved guards must be preserved. Never repair recovery by deleting guards, resetting the database, changing accounts or resubmitting an unknown order.

`UNKNOWN`/`SUBMITTING` means the outcome may already exist at the broker. Reconcile the complete relevant order history and live orders, all replacement IDs, actual fills and positions. Match stable client correlation, exact quantities/legs and timestamps. Immediate absence is not proof of no order. After bounded unsuccessful reads this build leaves the intent blocked for review. No CLI override can force resubmission. Known broker IDs are recovered directly. Tradier’s list endpoint covers the current market session; a lost ID not found before that session ends can remain UNKNOWN and require broker-assisted review. Absence from that endpoint is never treated as proof of no execution.

Dead signal work retains a reason. New authenticated notifications can cause a new current-state evaluation, but existing guards still apply. An expiration-day replay must never open an entry. A delayed counterpart may be retried within its entry window; unresolved data is not SKIP.

When the latest-state feed is missing a counterpart or still shows different session dates, pending signal work fetches again at the allowed interval without needing another notification. Retries remain bounded by the verified session's entry deadline and the task's one-hour lifetime. They never make stale data eligible, extend the entry window, bypass baseline/source guards, or turn SKIP into TRADE. Receipts retain the last evaluated alert dates, actions and expected session for diagnosis; historical receipts created before this feature do not contain that evidence.

## Permanent alert history

The member's Cloudflare SQLite database retains incoming `trade_alert.updated` notifications and their processing results, including SKIP, failed and paused processing, without automatic expiry. Every distinct full alert-feed data version observed through a successful authenticated fetch is also retained. Repeated polls with identical data share one snapshot record; notification metadata is retained even if the subsequent API fetch fails. The feed is latest-state, so versions that the provider never returned to this bot cannot be reconstructed.

`alert-history [AFTER_CURSOR] [LIMIT]` reads up to 100 entries per request through the authenticated CLI. The read-only phone tool `tradebot_alert_history` accepts `after` and `limit`; use `nextCursor` while `hasMore` is true. Existing clients may need to refresh their tool catalog. This is historical evidence, never an instruction to replay or trade. Ordinary status returns counts rather than loading all historical rows.

Upgrades add the receipts and latest full snapshot still present, labeled `retainedOnUpgrade`. Missing older full versions stay missing. Working receipts still use a seven-day cache and a 10,000 active-cache admission limit; pruning this cache does not delete permanent history, notification deduplication identities, or trade guards. No history-expiry job or automatic paid-plan enrollment is configured. Storage remains subject to the member's [Cloudflare limits](https://developers.cloudflare.com/durable-objects/platform/limits/).

Encrypted full-state backups include the history and its indexes. The existing 2 MiB online-backup limit still applies and fails explicitly without truncation or deleting cloud records; larger databases require a platform/offline backup procedure. Paginated history reads remain available for archive export but are not a replacement for a complete restorable trading ledger.

## Diagnostic codes

| Code | Meaning and action |
|---|---|
| `LIVE_ACTIVATION_REQUIRED` | Follow prepare-live and member confirmation; never edit a grant directly. |
| `RECONCILE_BEFORE_CONNECTION_CHANGE` | Resolve working/unknown orders and verify old live positions are absent before changing broker/account/mode. |
| `BROKER_REGULAR_SESSION_REQUIRED` | This adapter requires regular-session Day routing and cancellation no later than cash close plus 15 minutes. |
| `BASELINE_AND_SIGNED_TEST_REQUIRED` | Obtain authorized current feed data and a valid signed test, then baseline before resume. |
| `FEED_HTTP_401` / `FEED_HTTP_403` | Replace your own key securely or resolve provider access. No cached trading fallback. |
| `FEED_RATE_LIMIT` / `FEED_HTTP_429` | Wait for persisted retry time; do not create parallel polling clients. |
| `FEED_SCHEMA_UNSUPPORTED` / `UNSUPPORTED_LEVEL` | Verify current member contract; do not infer schema or level meaning. |
| `PAIR_UNRESOLVED` | Missing/mismatched counterpart. Inspect dates; bounded recovery will wait or stop. |
| `NOT_CURRENT_PRIOR_DAY_SESSION` | Missing calendar or stale/wrong-day signal. LIVE uses the selected broker calendar; simulation sessions are fixtures only. |
| `ENTRY_DEADLINE` | Entry window ended. No catch-up order. |
| `TRADE_ALREADY_CONSUMED` | Baseline or saved source/expiration guard forbids another allocation. |
| `CONFIG_REVISION_CONFLICT` | Re-read status, compare settings, update draft revision and review before retry. |
| `COMBINED_BUYING_POWER` | The combined plan and existing reservations exceed broker-reported buying power. Do not resize automatically. |
| `QUOTES_UNVERIFIED` / `EXACT_PM_CONTRACT_UNAVAILABLE` | Resolve actual instrument/quote entitlement; never invent a quote or substitute a contract. |
| `SUBMISSION_OUTCOME_UNCERTAIN` / `ORDER_NOT_YET_VISIBLE_REVIEW_REQUIRED` | Preserve state and reconcile; no blind mutation retry. |
| `EXISTING_CALLBACK_REPLACEMENT_REQUIRES_APPROVAL` | Show the current callback; only the member can authorize replacement. |
| `INVALID_OR_UNVERIFIED_DATA` | A schema or unexpected failure was sanitized. Inspect inputs, versions and tests without printing secrets. |

## Upgrade and migration

Use `upgrade` for current storage/configuration versions. It is guidance, not an automatic download or deployment. Before updating, pause, reconcile pending work and export a redacted status report. Make a complete private durable-state backup; the redacted export is not restorable state. For local SQLite, stop the service and back up the entire `.local` directory securely, including WAL files if present, retaining permissions. It contains secrets and must not enter Git or chat.

Keep the existing Durable Object namespace and object name. Do not recreate them under a new deployment name to bypass history. The current storage/configuration schema is revision 2 and unsupported Worker storage versions fail closed. Future migrations must preserve source/expiration guards, baselines, intents, replacement chains and tasks, and be tested against a backup before rollout. A migration is not permission to replay alerts. Use the encrypted backup/restore commands below. Prove an actual hosted restore drill for your deployment before relying on unattended operation.

Pin a reviewed Git revision, run `npm ci`, `npm run validate`, `npm run test:runtime`, and `npm run deploy:check`. Review changed dependencies and config schema. Deployment and paid plans require separate member instruction. Resume only after the readiness report remains accurate.

## Uninstall

`uninstall` returns these steps and deletes nothing. Pause new entries; inspect working orders, filled positions and unknown outcomes. Explicitly cancel bot-owned working orders if desired and confirm cancellation. Filled positions remain at the broker; manage them independently. Remove your own webhook only when you intend to stop its delivery:

```sh
npm run cli -- webhook delete --confirm
```

Export and retain the private complete database/guards for possible reinstalls. Stop local services or remove your own hosted deployment only after needed reconciliation/cancellation has completed. Revoke unused broker/API grants in the issuing service and remove local/hosted secrets. Never delete state while an order outcome is uncertain. Reinstallation requires retained guards and a fresh baseline, not a replay of old alerts.

## Encrypted full-state backups

`npm run cli -- backup .local/state-backup.json` writes a mode-0600 encrypted archive and never prints its contents. It includes immutable intents, dispatch IDs, source/expiration guards and pending deadlines. The control token encrypts it; preserve that token separately, along with your original provider/broker credentials. OAuth refresh rotations and live grants are not exported. The current online backup cap is 2 MiB of plaintext ledger; larger installations require an offline/platform backup procedure.

For a disaster restore, first stop the old installation so two receivers cannot operate simultaneously. Set up an empty replacement with the same control token and your own valid credentials. After explicit approval, run `npm run cli -- restore .local/state-backup.json --confirm`. It refuses to overwrite any existing ledger. Restore pauses/deactivates new execution, retains guards and restores pending tasks, including previously approved deadline cancellations. Verify the callback/test, baseline current alerts, inspect all existing orders and run recover before preparing a new live activation. A signature/key mismatch or missing guard blocks restoration. Keep the old archive intact.

`deactivate-live` revokes the grant and pauses entries/repricing. Reconciliation and cancellation of already-owned orders continue. Changing quantity settings also deactivates LIVE mode. Backup after meaningful configuration or execution changes, and validate retention/restore within your hosting account.

## Routine phone operation

A configured agent connection can inspect state and recorded fills, pause/deactivate, disconnect itself, or propose settings, resume, activation and known-order cancellation for private owner review. Follow [mobile agents](mobile-agents.md). The optional MCP and HTTP tools use separate OAuth grants; do not give a remote agent the CLI administrator token or the private owner key. Financial approval stays with the member in their own installation's review page. No tool can place an arbitrary order, select an account, expose credentials or execute shell commands.

An approval is bound to the configuration revision and can be claimed once. A failed, disconnected or uncertain approval must be investigated through status; do not blindly retry it. Settings changes pause and revoke activation. Cancellation remains queued until reconciled at the broker. OAuth records and review capabilities are excluded from backup and restore, so reconnect agents after restore. Existing trading guards and frozen intent records remain unchanged. Technical upgrades, credential changes and recovery still use the setup workflow, not the limited phone connection.

### Previously configured numeric limits

This version removes the additional contract, modeled-loss, fee, cash-reserve and quote-age controls from Overnight Options. New settings omit `risk`; an old `risk: null` draft remains readable and unchanged. A configuration or saved intent with non-null legacy `risk` is rejected for review, rather than silently discarding previously approved limits. Keep that installation on its prior runtime with its complete ledger until a separately reviewed migration is available. Do not delete history or strip limits from saved intents to bypass this boundary.
