# Security and private data

Do not post credentials, member identities, complete account numbers, private exports or raw broker/provider errors in issues or chat. Report problems privately to the repository owner through an already-established contact channel; no public security address has been selected.

Use the private terminal secret prompts. Local secrets/state, environment files and private keys are ignored. `npm run secret-scan` checks distributable files for known token patterns, private keys and private machine paths, without printing matches. It supplements manual review and cannot detect every secret. CI also audits dependencies.

The member runtime can route real orders only after explicit member activation and current preflight checks. New installations are paused with live execution disabled; development tests use simulation or mocked brokers. Never bypass activation gates. The separate public instructions site only distributes static software and documentation; it must never receive member credentials, configuration or trade callbacks. Treat all webhook/API data as untrusted; signatures authenticate delivery but do not authorize an order. Keep authenticated control separate from provider callbacks and place member-hosted endpoints behind appropriate ingress limits before public deployment.

Rotate a compromised control token, provider key or broker grant at its issuer and replace local/hosted secrets. Provider-key rotation requires webhook re-registration and verification. Existing accepted orders require reconciliation even if access is revoked. Preserve the durable ledger and guards throughout recovery.
