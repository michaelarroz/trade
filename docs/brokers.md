# Tradier connection

**Connecting both broker and feed?** Use the [single private setup window](private-setup.md). It guides both connections in one tab and waits for the setup agent before each next step. The commands below also support completing just one missing connection.

Tradier is the only broker offered for current member setup. Retained compatibility code is not an onboarding recommendation.

Each installation belongs to one member using their own account and credentials. A personal API grant is not permission to run a centrally operated multi-user brokerage service. Follow the broker's account and API requirements. The framework has separate read/preview transport helpers and live execution adapters gated by persisted member approval and bot-owned intents.

## Private local credential window

During paused initial setup, the setup agent runs `npm run cli -- broker-import tradier` in the member's existing installation, then opens the returned local URL on that same computer. The member privately pastes the Tradier API Access token, and clicks **Save connection**. Fields are masked. Never enter a brokerage password, paste these credentials in chat, or have the agent inspect/screenshot the filled form.

The temporary window closes after one successful save or ten minutes. It saves only the selected broker's credentials in the private local secret file and reports success without values. It makes no broker requests, selects no account, changes no trading settings, and does not upload or enable trading. Different existing credentials require a separate private replacement review rather than silent overwrite. After saving, the setup agent continues authorized read-only checks and explicit account selection, then the strategy API/webhook setup. Broker keys are uploaded only to the member's approved hosting through the normal reviewed deployment workflow.

This local setup page is not hosted on the public website or accessible from another phone. If a local browser window is unavailable, use the existing hidden terminal prompts or continue with a local coding agent. Routine phone management remains available after hosting and agent connection setup.

## Verify and choose the account

After saving the production token, the agent runs `npm run cli -- tradier-accounts`. Show the masked choices and request explicit selection even for one account. Run `npm run cli -- select-tradier LAST_FOUR` with the approved ending. This verifies read access and saves the account privately in the paused draft. A missing or ambiguous ending requires private review. Never pick by list order. Use `connections` to recheck an already selected draft. Hosted verification still follows deployment.

## Distribution and authorization review

Reviewed December 2, 2026: [Tradier's overview](https://docs.tradier.com/brokerage-api/getting-started) distinguishes personal development from public/distributed applications, which it says require Partner status and OAuth. This release implements personal token transport, not Tradier Partner OAuth. Do not infer that public distribution or self-hosting exempts this installation from those terms. Obtain confirmation of the applicable broker-approved authorization path before live use; simulation remains available while that is unresolved.

## Tradier

Obtain your own personal production token from [Tradier API Settings](https://web.tradier.com/user/api), following [official setup](https://docs.tradier.com/brokerage-api/getting-started). Store it using `npm run cli -- secret TRADIER_ACCESS_TOKEN`. LIVE uses `https://api.tradier.com/v1`. Sandbox tokens can be used for read-only `connections`; simulation itself does not send sandbox orders. An explicitly requested [separate paper runner](paper-testing.md) can submit virtual-fund orders to Tradier sandbox. It is not required for normal member setup.

The adapter validates the selected account through `/user/profile` and checks account balances. It queries option chains by underlying SPX/RUT, then requires the exact expiration and SPXW/RUTW root. It reads quote bid/ask timestamps, complete positions and paginated current-session orders, including Tradier's literal `"null"` marker for empty collections. PM classification follows the documented SPXW/RUTW product roots; no live option symbol is constructed from guessed strikes. Unsupported or missing metadata blocks entry. Fees include commission. Each actual order is previewed against the account first.

For **Overnight Options**, execution is one four-leg Day market order, form encoded with `class=multileg`, `type=market`, `duration=day`, a correlation `tag`, and each leg's symbol, quantity and opening side. Preview uses `preview=true`; the live submission omits it and has no price field. No market repricing is performed. Cancellation is an explicit DELETE for a durable bot-owned ID. See [trading](https://docs.tradier.com/brokerage-api/trading) and [preview](https://docs.tradier.com/trading/preview-order).

The adapter distinguishes acknowledgement from fill and uses per-leg execution quantities and average fill prices. Missing execution prices remain unknown. A lost POST response is never retried. Stored IDs can be queried directly; recovery without an ID searches correlation tags with `includeTags=true`, walking all current-session pages. [Tradier's list endpoint](https://docs.tradier.com/brokerage-api/accounts/get-account-orders) is current-session only. A missing ID after a session boundary may require broker-assisted manual review and stays UNKNOWN; clearing history is not silently interpreted as proof of nonexecution. Do not reset the ledger or resubmit it.

### Optional Tradier AI-agent connection

Tradier's separate **AI Agent Trading** page offers a hosted MCP connector authenticated with a Tradier API token. Its documented tools include account/position/order inspection, quotes, option chains, and two-to-four-leg market orders. It can assist with member-authorized account inspection, but connecting it also exposes trading tools; it is not inherently a read-only integration. See [Tradier MCP documentation](https://docs.tradier.com/brokerage-api/using-ai/tradier-mcp) and [data disclosure](https://tradier.com/legal/mcp-data-disclosure).

This project's automated execution uses the regular brokerage API token and does **not** require the MCP connection. The member's agent configures and operates the authenticated CLI; the hosted service receives alerts and enforces the selected strategy, sizing, durable duplicate guards and recovery. Direct MCP order placement would bypass this project's ledger and controls, so do not use it to execute the bot's alerts or resolve uncertain submissions by placing another trade. Never paste the credential-bearing MCP link into chat, logs or this repository.

## Session and instrument policy

Session dates, holidays, early closes and the next trading day come from the selected broker's calendar. LIVE is restricted to regular-session Day orders, bounded by cash close plus 15 minutes; stricter contract or broker hours can shorten that. Member timing must fit this boundary. No Curb/GTH routing is enabled. Confirm your broker accepts the chosen window; a cash calendar alone does not promise broker acceptance. [Cboe hours](https://www.cboe.com/about/hours/us-options/) and [complex-order tick rules](https://cdn.cboe.com/resources/membership/US-Options-Complex-Book-Process-pdf.pdf) establish the supported exchange session and net-credit ticks (SPX 0.05, RUT 0.01).

Overnight Options expiration dates do not authorize substituting another contract. SPXW/RUTW availability and quote entitlement must be verified for the member's actual account. A fresh quote timestamp and accepted preview are required before entry; no invented or cached-price fallback is used.

After expiration, filled reserves release only after stable terminal orders and two successful broker position reads at least five minutes apart show the exact legs absent. This does not calculate settlement cash or realized P&L, and does not close a position itself.
