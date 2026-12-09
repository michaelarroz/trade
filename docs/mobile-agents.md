# Manage your own bot from a phone

After initial installation, a compatible connected agent can manage routine bot operations from your phone. Your bot runs in **your own Cloudflare account**, so receiving alerts and processing pending work does not depend on an open chat or a running phone.

This is independent open-source software, not financial advice. You choose and approve your accounts, settings and trading decisions, and remain responsible for execution and position sizing. Connecting an agent permits its provider to receive tool results such as masked account details, settings and recorded trades. The public instructions website receives none of this information. Broker keys and the separate private owner key are never returned by agent tools.

## What you can manage

| Ask your connected agent | What happens |
| --- | --- |
| “Show my bot’s status and settings.” | Reads the current persisted mode, masked account, settings and readiness. |
| “Show recorded working orders and fills.” | Reads the bot ledger, with simulation labels and unknown prices preserved. Confirm real positions directly with your broker. |
| “Pause new entries.” | Pauses new entries. Working-order recovery and deadline cancellation continue; filled positions stay open. |
| “Disable live trading.” | Revokes activation and pauses. This does not liquidate positions or cancel all working orders. |
| “Prepare these quantities, timing or risk limits for my review.” | Creates an expiring private review link; nothing changes until you review and approve. |
| “Prepare to resume / activate.” | Requires your review. Live activation still requires current preflight, baseline and signed webhook checks. |
| “Prepare cancellation of this bot-owned intent.” | Requires your review. A queued cancellation is not a confirmed cancellation or a position close. |
| “Disconnect this agent.” | Revokes this connection only. It does not pause trading. |

The connection offers no arbitrary-order, automatic exit, shell, deployment, account-selection or credential-editing tool. Initial setup, broker/account changes, secret rotation, software upgrades and disaster recovery still need the installation’s authorized technical setup process; an MCP-only agent is not a remote terminal. The internal simulation dashboard remains separate. Overnight Options is the only live-capable strategy.

## Connect once during setup

Your setup agent performs the technical work. You authorize the agent service and privately save your owner key in a password manager accessible on your phone. Do not paste any key into chat, a URL, or a command argument.

1. Complete the initial member-owned hosting setup in [Cloudflare setup](cloudflare-setup.md), with trading paused. Confirm the HTTPS runtime address. This must be your bot’s address, not the public instructions site.
2. In the chosen agent service, begin adding a **custom remote MCP connection**, using `https://YOUR-BOT-HOST/mcp`. Choose **OAuth with automatic registration (DCR)** and a public client (`none` token-endpoint authentication). This server does not support CIMD, static client secrets, API-key authentication for MCP, or anonymous access. Get the exact OAuth redirect/callback URI shown by that service. If setup requires a first failed connection to reveal the callback, leave it unconnected until the callback is allowlisted. Never guess or allowlist an entire domain.
3. The setup agent writes a local JSON array containing only the member-approved, exact HTTPS callback URIs. For example, `callbacks.json` is an array of strings; use the actual callback values shown by the services, not a sample hostname. Use separate callbacks when the services require them.
4. The setup agent runs `npm run cli -- agent-setup HTTPS_RUNTIME_ORIGIN callbacks.json`. It validates the origin and callback list, saves settings privately, and generates a random owner key in `.local/agent-owner-key.txt` when one does not already exist. The CLI reports the file location, never its contents. The member opens that private file themselves and saves the key in their password manager. The setup agent must not read it into tool output or chat.
5. Review the hosting change, then have the setup agent run `npm run cli -- upload-secrets --confirm`. The owner-approved deployment must contain this version of the runtime. The three optional settings are `AGENT_ORIGIN`, `AGENT_OWNER_KEY` and `AGENT_REDIRECT_URIS`. All three must be configured; otherwise the agent routes are disabled. Changing runtime secrets pauses trading and revokes prior activation/baseline proofs; complete the normal verification again before reactivation. Do this before the final activation review.
6. Complete the OAuth connection in your agent service. A consent page opens at **your bot’s HTTPS address**. Check the exact callback and permissions, then enter your owner key privately. `bot:read` permits masked state inspection; `bot:manage` additionally permits pausing, deactivation, disconnecting this connection and proposing changes. Broker credentials and the CLI control token are not used for this sign-in.
7. Install/enable the connection in a conversation. On the intended phone, ask it to read status and confirm the expected masked account and paused state. While still paused, test the pause command and a settings proposal. Open the review on the phone, inspect it, and leave it unapproved if you do not want the change. Verify that a proposal alone has not changed anything.
8. Only after connection, webhook and broker setup checks pass, continue the separate live-activation review. A working MCP connection does not certify trading readiness.

There is no project-operated account service, relay or shared member database. Each agent connects from its provider’s infrastructure directly to your HTTPS runtime. Each OAuth authorization creates a separate revocable token family. Access tokens last at most one hour; rotating refresh tokens keep a connection usable for at most 30 days, then sign in again. Owner-key or callback-list changes invalidate old connections. If an agent app does not support the protocol, scopes, authorization or mobile tools on your plan, setup remains blocked for that client; never disable authentication to work around it.

## ChatGPT, Claude and other clients

Use the current service UI and documentation; labels, plans and mobile features can change.

- **ChatGPT:** the [official custom MCP instructions](https://developers.openai.com/api/docs/guides/custom-mcp-server) describe adding a custom server as a plugin through ChatGPT on the web and installing it in a conversation. Use OAuth and DCR for this implementation. Verify that the member’s intended phone app or mobile browser actually exposes and invokes that connection. The documentation reviewed for this release does not establish universal native-mobile availability; do not promise it for every ChatGPT plan or device.
- **Claude:** [custom remote connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) connect through Anthropic’s cloud, including when used from mobile. Choose OAuth and automatic registration. Initial configuration may be easier on the web; verify the chosen mobile client after connecting. Interactive MCP widgets are not required; tools return plain text and private review links.
- **Other agents:** support Streamable HTTP MCP plus OAuth authorization-code flow with S256 PKCE, exact resource binding, DCR and refresh rotation. The server negotiates protocol versions `2025-11-25`, `2025-06-18` and `2025-03-26`. Agents with ordinary HTTP tool support can use the same OAuth authorization with `POST /agent/api`. There is no guarantee that every product called an “AI agent” implements these capabilities.

Compatibility is designed at the protocol level. Automated local tests cover the implementation; an actual hosted connection from ChatGPT and Claude has not yet been verified in this development session. A setup agent must finish the real client/device acceptance check before describing phone management as ready for that member.

## Approving a change on your phone

Your agent returns a link on your own bot’s domain. It contains an opaque proposal ID, not a credential. The first page asks you to sign in privately; it does not reveal configuration. Then it shows the exact current and proposed settings, configuration revision, and activation preflight when applicable. You explicitly approve the change yourself. Your agent must never enter the owner key or click approval on your behalf.

Review sessions use Secure, HttpOnly, SameSite cookies and same-origin form checks. Proposals expire after ten minutes and are single-use. A different configuration revision, expired proposal or disconnected agent blocks approval. Settings changes pause trading and revoke live activation; they apply only to future unclaimed intents. Existing positions and frozen allocations are preserved.

If a connection drops during approval, inspect current status. An applying/failed proposal cannot be retried; uncertain actions must be reconciled before a new request. Never repeatedly approve to force a missing result. A settings change may require a new activation review. Real financial decisions and approval stay with you.

## Agent/API contract

All URLs below belong to the member’s runtime:

- `GET /agent/manifest.json`: public tool catalog and operating instructions, with no member data.
- `GET /agent/openapi.json`: public OpenAPI schema for the separate member HTTP interface.
- `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-authorization-server`: OAuth discovery.
- `POST /agent/register`: DCR restricted to exact owner-allowlisted callback URIs.
- `GET/POST /agent/authorize`: private member consent; S256 PKCE and resource binding required.
- `POST /agent/token`: authorization-code exchange or rotating refresh; public-client authentication only.
- `POST /agent/revoke`: RFC 7009-style token-family revocation. Disconnecting inside an agent service may not call this endpoint; use the disconnect tool to explicitly revoke, or rotate the owner key for all connections.
- `POST /mcp`: authenticated, stateless JSON responses over Streamable HTTP. Request `Accept: application/json, text/event-stream` and send `Content-Type: application/json`. No server-initiated SSE stream or sampling is required; authenticated GET returns 405.
- `POST /agent/api`: OAuth bearer token, JSON `{ "name": "tradebot_status", "arguments": {} }`. It exposes the same narrow tools and review gates, not the administrator `/control` interface.
- `/agent/review/PROPOSAL_ID`: member-only sign-in and confirmation. Agents may return the link; they may not approve it.

Tokens are sent only in Authorization headers or OAuth form bodies, never URL query parameters. Standard OAuth authorization-code redirects necessarily include a short-lived, PKCE-bound code; do not log callback URLs. OAuth grants, review sessions and pending approvals are hashed-key records in the member’s database, expire, and are excluded from backups/restores. A restore requires reconnecting each agent. No connector record can be used as an execution-ledger guard or bypass the existing activation gates.

## Acceptance and recovery

Before ending setup, verify phone status reads, account masking, expired/revoked access denial, review opening, non-mutating proposals and a paused-state pause request. Confirm that the public publisher still has no MCP or write endpoints. Do not send real broker orders as a connection test.

The owner key is separate from the administrator control token and broker credentials. Treat it like a password. If it is lost or exposed, use private CLI entry (`npm run cli -- secret AGENT_OWNER_KEY`) to set a new random key of at least 32 characters and upload it after approval. This invalidates connections and pauses trading through credential-change protection. Reverify before activation. Failed private sign-ins are rate limited; wait ten minutes after repeated failures. Expired connector records are pruned during writes and bounded; storage exhaustion fails closed without deleting the trading ledger.
