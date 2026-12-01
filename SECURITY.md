# Security and private data

Do not post credentials, member identities, complete account numbers, private exports or raw broker/provider errors in issues or chat. Report problems privately to the repository owner through an already-established contact channel; no public security address has been selected.

Use the private terminal secret prompts. Local secrets/state, environment files and private keys are ignored. `npm run secret-scan` checks distributable files for known token patterns, private keys and private machine paths, without printing matches. It supplements manual review and cannot detect every secret. CI also audits dependencies.

This release never routes real order mutations. Do not bypass that boundary as a workaround. Treat all webhook/API data as untrusted; signatures authenticate delivery but do not authorize an order. Keep authenticated control separate from provider callbacks and place hosted endpoints behind appropriate ingress limits before public deployment.

Rotate a compromised control token, provider key or broker grant at its issuer and replace local/hosted secrets. Provider-key rotation requires webhook re-registration and verification. Existing accepted orders require reconciliation even if access is revoked. Preserve the durable ledger and guards throughout recovery.
