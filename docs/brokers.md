# Personal broker connections

Each installation belongs to one member. Use that member's own credentials and explicitly selected account/environment. A personal OAuth app is not authorization for a centrally operated multi-user trading service. The real connection adapters expose reads and preview/dry-run only; all real submission, replacement and cancellation methods throw `LIVE_EXECUTION_COMPILED_OUT`.

## Tradier

Obtain your own personal production or sandbox token from [Tradier API Settings](https://web.tradier.com/user/api), following [the official setup guide](https://docs.tradier.com/brokerage-api/getting-started). Store it through `npm run cli -- secret TRADIER_ACCESS_TOKEN`.

Production uses `https://api.tradier.com/v1`; sandbox uses `https://sandbox.tradier.com/v1`. Authentication is Bearer plus `Accept: application/json`. The adapter reads `/user/profile`, normalizes one/multiple accounts, checks your exact selected account, then reads `/accounts/{accountId}/balances`. Invalid credentials or an unavailable account fail closed; no first-account fallback.

For the **Infolytics strategy**, execution is one multileg Day market order with no `price` field. The encoder uses form fields `class=multileg`, `symbol`, `type=market`, `duration=day`, `tag`, and each `option_symbol[n]`, `quantity[n]`, `side[n]`. Its only network order-validation method adds `preview=true`. Four equal-quantity opening legs are required. No limit mode is exposed for this strategy. Tradier's general API capabilities are not a universal strategy policy.

Read [Tradier trading documentation](https://docs.tradier.com/brokerage-api/trading) for current credentials, form encoding, market data and preview behavior. HTTP/quota errors are sanitized; raw broker errors and credentials are not logged. Sandbox quotes can be delayed and cannot demonstrate live quote readiness. The account-specific multileg preview response, permissions, instrument metadata and full historical-recovery coverage remain unverified in this release. A successful connection does not prove them.

## tastytrade

Follow [the official OAuth guide](https://developer.tastytrade.com/docs/authentication/oauth2/). In your own account go to **Manage → My Profile → API → OAuth Applications**. Create your personal OAuth client and personal grant, completing signup and 2FA yourself. Use your own valid redirect URI if requested. Limit permissions to what your personal installation needs; connection checks need reads, while future trading would require trading permission. Never provide your brokerage password to the agent.

Store `TASTYTRADE_CLIENT_SECRET` and `TASTYTRADE_REFRESH_TOKEN` through separate CLI secret prompts. The personal grant flow does not require this adapter to send a client ID. Production and certification credentials are separate: `https://api.tastyworks.com` and `https://api.cert.tastyworks.com`.

The adapter exchanges the refresh grant at `/oauth/token`, supplies a product/version User-Agent, uses Bearer access tokens, refreshes ahead of expiry and coalesces concurrent refreshes. No returned refresh token means the existing grant is retained. Unexpected rotation requires a secure persistence callback; otherwise it blocks. Reads may retry once after a 401 refresh. No money-moving writes are retried.

It reads `/customers/me/accounts`, requires the selected open personal owner account, and reads balances. See [accounts and authority](https://developer.tastytrade.com/docs/concepts/accounts-and-customers/). Options approval remains a separate unverified capability.

For the **Infolytics strategy**, use the step-down Day net-credit limit ladder. [Multi-leg documentation](https://developer.tastytrade.com/docs/guides/multi-leg-spreads/) describes the order envelope and `/accounts/{account}/orders/dry-run`. The adapter includes `external-identifier`, `price-effect=Credit`, and four exact opening legs. It blocks warnings/incomplete preview evidence. The account-specific response has not been exercised here.

History reads use explicit date bounds and walk all pages; incomplete pagination fails closed. Correlation identifiers help locate orders but are not broker-enforced idempotency keys. Consult [retry rules](https://developer.tastytrade.com/docs/guides/idempotency-and-retries/), [pagination](https://developer.tastytrade.com/docs/guides/pagination-and-filtering/) and [order lifecycle](https://developer.tastytrade.com/docs/concepts/order-lifecycle/). An empty immediate search does not authorize resubmission. Partial execution, pending native replacement, cancellation acknowledgement and actual fill prices require broker evidence; live status normalization and replacement routing are not enabled here.

## Instrument and hours blocker

Resolve each live option from broker-listed instrument/chain metadata. A symbol string alone is not proof of PM settlement or exact expiry. Cboe distinguishes [SPX/SPXW](https://www.cboe.com/tradable-products/sp-500/spx-options/spx-specifications/) and [RUT/RUTW](https://www.cboe.com/tradable_products/ftse_russell/russell_2000_index_options/rut_specifications/); these public specifications do not establish your broker's routing hours or entitlement. Infolytics dates do not authorize substituting a nonlisted contract. The current runtime deliberately lacks live chain/quote/hours normalization, so it cannot clear this blocker.
