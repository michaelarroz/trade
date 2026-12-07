# Open Source Tradebot

Independent MIT-licensed software and self-contained instructions for people who want to operate their own trading automation. The maintainer does not manage member accounts. Users own hosting, credentials, settings, review and activation. No financial advice or promised trading outcome.

## Surfaces

- Public website: read-only Next.js instructions, verified source downloads and the maintainer repository link. No member login, credentials, configuration, trading runtime or database. The current repository is private; public source bundles remain available without GitHub access.
- Personal runtime: the member's own Cloudflare Worker and SQLite Durable Object, or local SQLite installation. Existing live execution supports Overnight Options only, with Tradier MARKET and tastytrade LADDER rules.
- Internal working model: a separate simulation-only mobile interface for testing concurrent saved strategies, webhook receipts and shared simulated risk limits. It must never accept broker credentials or claim that a practice result is a real fill. Its database and deployment must be separate from both publisher and live runtime.

## User decisions already supplied

Keep the public site instructional. Offer a simple mobile experience after installation. Save several strategies and test them simultaneously. Include stocks and other instruments in the extension design, not just SPX/RUT. Allow agents to configure documented, validated rules. Provide complete Cloudflare setup instructions. No cloud deployment or real trading is authorized by this local build.

## Readiness truth

New installations remain paused. Broker-specific adapters, activation, recovery and shared-account reservations must be tested before any additional strategy can execute live. The internal model's stock, ETF and long-option examples are synthetic simulations, not live integrations or investment recommendations. No arbitrary code execution from strategy definitions.

## Design use scene

Platform: responsive web. Nontechnical adults read setup instructions on a computer with their coding agent, then check a personal installation from a phone. Prioritize ownership boundaries, a clear next step, trading state, saved rules, and receipts over performance charts. No balance or profit claims. Success means a reader understands what they install, where it runs, what is implemented and what still needs approval.

## Owner visual preference

Use an iOS-inspired dark theme across the public guide and separate internal model. Replace the previous cream background and serif typography. Prefer familiar native-style navigation and grouped settings.
