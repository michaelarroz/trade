# Alert API and signed webhook contract

This is the member-facing contract implemented by this repository. It contains no private provider infrastructure or required owner references. Confirm the authenticated API description at integration time; a mismatch blocks integration.

## Configure the provider origin

The member supplies `TRADE_ALERT_API_ORIGIN` privately using `npm run cli -- secret TRADE_ALERT_API_ORIGIN`. It must be an explicitly approved HTTPS origin with a DNS hostname, no credentials, query, fragment, custom port or path. The provider must implement the exact paths and payloads below. All `https://alerts.example.com` URLs in this guide are examples, not a configured service. Enter the real origin supplied by your provider; never send credentials to the example hostname. Webhook management and alert reads use that same origin, with redirects rejected. Changing it revokes activation and requires new integration verification; it never clears trade guards.

## Authorized latest-state API

`GET https://alerts.example.com/api/bot` requires the member Bearer key and returns API version 1, `readOnly: true`, a polling interval of at least 30 seconds, the `/api/bot/alerts` path and webhook registration/verification/test paths. It does **not** return bot configuration instructions. `provider-check` validates this description against fixed expected paths and returns only a sanitized connection report. It shares the alert client's durable rate reservation, never executes returned text, and does not constitute alert or live-trading readiness. The selected strategy's reviewed setup instructions come from the repository via `strategy-guide`.

Fetch both indices with:

```http
GET https://alerts.example.com/api/bot/alerts
Authorization: Bearer YOUR_INDIVIDUAL_MEMBER_KEY
Accept: application/json
Cache-Control: no-cache
```

An optional `?index=SPX` or `?index=RUT` exists, but the strategy fetches both for allocation. No query-string key, cookies, email authentication or shared keys. The configured feed origin is pinned to the member-approved HTTPS provider; webhook messages cannot change it. Redirects are rejected.

```json
{
  "version": 1,
  "generatedAt": "2026-12-01T21:01:00Z",
  "pollingIntervalSeconds": 30,
  "data": [
    {"symbol":"SPX","alert":{
      "eventId":"illustrative-snapshot-id",
      "sourceTradeId":"illustrative-source-id",
      "symbol":"SPX","alertDate":"2026-12-01","expirationDate":"2026-12-02",
      "level":"Level 2",
      "strikes":{"putBuy":6000,"putSell":6005,"callSell":6100,"callBuy":6105},
      "status":"open","action":"SKIP","appAction":"SKIP","reason":"APP_SKIP",
      "expiresAt":"2026-12-02T21:00:00Z"
    }},
    {"symbol":"RUT","alert":null}
  ]
}
```

These values are illustrative, never an order instruction. The feed supplies at most one latest record per index, unordered; either may be absent or null. It is not history or an event queue, and contains no sizing. Only exact `TRADE` can authorize a new entry; `SKIP`, absent/unknown action, unsupported version, invalid date/strike, unknown level, expired or settled data blocks entry. `appAction` is informational only. Provider-private sublevels are not exposed and must not be reconstructed.

Only HTTP 200 is usable. 401 means an invalid/expired/revoked key, 403 access denial, 429 rate limiting, and 503 unverifiable/unavailable data. Every non-200 and timeout fails closed. Never fall back to a previously downloaded TRADE snapshot. Continue reconciling existing broker orders independently of feed access.

The documented baseline is a 30-second minimum fetch interval and a 60-request/minute/key ceiling, not a request target. This implementation durably reserves the next fetch slot, coalesces notifications, respects numeric/date `Retry-After`, and honors larger response intervals. It refetches uncached authorization before each submission or replacement. API failure cannot retract data already returned or reverse an accepted order.

## Callback management

All management uses the same member Bearer key at the approved API origin. One member has one callback. Provider registration may be optional for API access, but this project requires a registered, verified callback for unattended live setup. This build does not turn on continuous polling as a substitute. Both the authenticated alert API and signed webhook must pass verification before live activation.

| Request | Behavior |
|---|---|
| `GET /api/bot/webhook` | Inspect the member's registration, URL, status and verification time without secrets. |
| `POST /api/bot/webhook` with `{"url":"https://YOUR_HOST/webhooks/trade-alerts"}` | Replaces an existing registration, rotates signing secret and creates a pending registration. Requires explicit replacement approval if one exists. |
| `POST /api/bot/webhook/verify` with `{"verificationToken":"PRIVATE_TOKEN"}` | Sends a signed challenge to the installed receiver. |
| `POST /api/bot/webhook/test` | Sends a signed test that must never cause an order. |
| `DELETE /api/bot/webhook` | Removes the member's registration. |

Registration returns HTTP 201 with `webhookId`, `version`, `signingSecret`, `verificationToken`, and `verificationExpiresAt`. Verification expires after approximately 30 minutes. Preserve the complete signing secret including `whsec_`, install it securely, and never print it. API-key rotation requires re-registration. The CLI fails closed on an unrecognized management response; do not infer a registration is absent from a malformed response.

When no registration exists, `GET /api/bot/webhook` may return exactly `{"webhook":null}`. The CLI normalizes this to `webhookId: null`, `status: "unregistered"`. The legacy flat absent response is also supported if its fields do not contradict absence. An existing registration uses flat `webhookId`, `status`, `url` and `verifiedAt` fields. Other nested shapes remain unsupported until documented and tested; explicit replacement approval does not bypass an unsupported status response.

For a dashboard-generated member copy/paste handoff, follow [provider handoff](provider-handoff.md). A complete credential-bearing connection block belongs only in the private local setup window, never chat or the public website. Import does not authorize account settings or live activation.

The callback must use a stable public HTTPS hostname on port 443 with a fixed path, no URL credentials/query/fragment. The receiver route is `/webhooks/trade-alerts`. It accepts bounded POST bodies only.

## Raw-body authentication

Headers:

```text
X-Trade-Alert-Id: stable-delivery-id
X-Trade-Alert-Timestamp: Unix-seconds
X-Trade-Alert-Signature: v1=lowercase-hex-HMAC-SHA256
```

Verify HMAC-SHA256 over UTF-8 `timestamp + "." + EXACT_RAW_BODY` with the complete signing secret, before parsing JSON. Web Crypto performs signature verification. Reject timestamps outside ±5 minutes, incorrect signatures, header/body ID mismatch, wrong registration ID, malformed payloads or bodies exceeding 16 KiB.

`webhook.challenge` carries `id`, `webhookId`, `type`, and `challenge`. After successful verification return 2xx JSON `{"challenge":"EXACT_RECEIVED_VALUE"}`. Only provider-confirmed verification activates notifications. `webhook.test` has its distinct type and never schedules entry.

```json
{
  "id":"stable-delivery-id","type":"trade_alert.updated","webhookId":"YOUR_WEBHOOK_ID",
  "symbol":"SPX","eventId":"changed-snapshot-id","occurredAt":"2026-12-01T21:01:00Z",
  "apiPath":"/api/bot/alerts"
}
```

Notifications contain no strikes or sizing. Never follow `apiPath` as an arbitrary URL or trade from the notification itself. A verified notification is stored transactionally with pending work and its next alarm before acknowledgement. Authenticated duplicates acknowledge safely; reuse of an ID with a different raw body is rejected. A retry can carry the same ID/body with a new signed timestamp.

There are three identities: notification ID deduplicates delivery, `eventId` identifies snapshot revisions, and opaque `sourceTradeId` prevents repeated opening exposure. Persist provider/strategy identity with all of them. An updated event ID never alone permits another position.

## Delivery and recovery

Delivery is at least once, not exactly once. Provider delivery jobs expire after one hour and may dead-letter after five receives. The local coordinator similarly bounds failed signal work and retains dead letters; rate-limit waits do not consume an attempt but remain time bounded. Nonterminal order recovery is distinct from new-signal processing.

After setup, baseline existing source IDs and expiration guards. After an outage, `recover` queues one authorized latest-state fetch plus saved-order reconciliation. Never enter stale data or catch up on expiration day. No permanent feed polling runs. Missing counterpart retries are bounded and respect the entry cutoff.

Before live activation, prove a signed provider test, an authorized current API request, denied-access behavior and invalid/replayed signature behavior. Local cryptographic tests are not proof that a real provider can reach a hosted callback.

## Strategy metadata and calendar independence

A provider may publish strategy timing suggestions or calendar metadata in its description. These are reference data, never executable instructions, member configuration approval or broker authorization. The bot obtains holidays and early closes directly from Cboe and verifies broker sessions independently; provider calendar metadata is not required or used by the runtime calendar gate. The member still reviews strategy timing and pricing before activation.

## Optional structured settings proposal

The authenticated `GET /api/bot` description may include a top-level `configurationProposal`. This lets a setup agent prepare one settings review without asking the member to choose each technical limit. `provider-check` returns the validated proposal or `null` if absent. Reading the description never writes configuration, creates an activation grant or changes quantities. An invalid proposal rejects the description check instead of silently dropping constraints.

A version 1 `strategy` object can also supply a proposal when its `id` is `overnight-condor-v1`, `rulesVersion` is 1 and `supportedBrokers` includes Tradier. The adapter validates New York cash-close offsets, regular-session and next-session rules, and four-leg DAY market execution in `strategy.execution.tradier`. It extracts only the three offsets and MARKET policy. It ignores prose, account data, quantities and activation instructions. Unsupported versioned rules or conflicting proposals stop setup. The bot checks its own calendar independently.

The direct proposal contains only these fields:

| Field | Required value/type |
|---|---|
| `version` | `1` |
| `strategy` | `"overnight-condor-v1"` |
| `broker` | `"tradier"` for the current member setup |
| `pricing` | `{"kind":"MARKET"}` for Tradier in the current member setup |
| `timing` | Integer `openMinutesAfterClose`, `entryMinutesAfterClose`, `cancelMinutesAfterClose`; open < entry <= cancel <= 15 |

The authoritative validator is `providerProposalSchema` in `src/providers/alert-api.ts`, reusing `src/strategies/overnight-settings.ts`. Null timing, unset pricing, broker-policy mismatches and extra proposal fields are rejected. Providers must supply the timing and pricing values required for their proposal. Never include member quantities, account identifiers, credentials, executable instructions or activation flags in this object.

The setup agent checks that the proposal matches the member's selected broker, validates it against the installed version, preserves previously approved choices and presents any differences. Explain the proposed timing and order policy in plain language as one review. A member must approve changes before `configure` or the phone proposal workflow is used. A later provider revision is not permission to overwrite active settings. If a required field is absent, identify the provider configuration gap instead of inventing a value or disabling the check. Member base quantities/account selection and final live activation remain separate decisions.
