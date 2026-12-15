# Install through the public instructions API

The publisher's site is a static Next.js application on AWS Amplify. Its homepage provides instructions and source links; it has no member configuration forms. Agents start at `/llms.txt` or `/api/v1/manifest.json`. No member Git installation, GitHub account or repository clone is required. Node.js 22.23+ and access to the npm registry are still required to install the locked software dependencies.

This public API publishes software and instructions only. It is not an MCP server, configuration submission endpoint, broker proxy, webhook receiver or trading service. Never send credentials, account identifiers, configuration, logs or backups to it, including in URL parameters. The separate provider API authenticates alert subscriptions; the separate member backend owns execution and durable state. The instructions site has no application database, login, analytics or runtime collection code. Hosting infrastructure may retain ordinary request metadata; do not promise that no network logs exist.

## Agent bootstrap

1. Use the HTTPS site origin supplied by the member. Fetch `/api/v1/manifest.json` without credentials. Validate `apiVersion=1`, `service=universal-trade-agent-instructions` and a 64-character hexadecimal `releaseId`. Resolve root-relative resource URLs against that same origin.
2. Pin `manifest`, which points to `/api/v1/releases/RELEASE_ID/manifest.json`. Read its `instructions` and selected strategy documents. Keep this exact release for the entire installation; do not mix the latest aliases with a previously downloaded release. A missing pinned resource is a blocker, not permission to silently upgrade.
3. Download `installation.installer.href` as `install.mjs` and `installation.bundle.href` as `installation.json`. Check each download's SHA-256 against the pinned manifest. Inspect the installer before executing it. Hashes detect corruption and mismatched downloads; they do not independently authenticate the publisher. Use a trusted origin. Never execute a remote response by piping it to a shell.
4. Choose a dedicated empty folder outside unrelated repositories. The installer refuses an existing installation and does not run npm, read credentials, configure hosting or enable trading. With Node.js installed, run the following using the actual pinned HTTPS URL and the member-approved folder:

```sh
node install.mjs --manifest https://YOUR_SETUP_SITE/api/v1/releases/RELEASE_ID/manifest.json --directory "My Trading Bot"
```

The installer downloads the bundle again from that pinned manifest, checks its hash and release ID, validates every path and file digest, and extracts ordinary files. There are no archive symlinks, executable install hooks or Git metadata in the JSON bundle. A failed or interrupted extraction must be inspected; never overwrite a partially populated or established installation blindly.

5. Switch to the extracted folder and follow the pinned [live setup](live-setup.md). Start with `npm ci`, `npm run validate`, `npm run test:runtime`, `npm run demo`, and `npm run cli -- setup`. Installation checks use simulation/mock brokers. The installed bot starts in LIVE production mode with execution disabled and paused, zero quantities and no account. Tests are internal checks, not a separate member simulation setup. Do not build a new trading engine or invent undocumented commands.
6. Ask one plain-language question at a time. Use Tradier, the only broker offered for current member setup. Let the member select their compatible external strategy provider, account and settings. Check the broker authorization requirements in [brokers.md](brokers.md). Guide private credential entry locally, prepare member-owned hosting, obtain deployment approval, verify the integration and complete one final settings-and-live-activation review. Passing offline tests is not live readiness.

If the agent already has folder and terminal access, adding a sidebar project must not interrupt setup. If required access is missing, guide only that step. The instructions API itself cannot create a folder in a member's computer or grant hosting permissions.

## Configuration and operation

- `config.schema.json`: current configuration shape and broker-specific pricing constraints. Retained compatibility identifiers do not expand the current Tradier-only onboarding scope. Additional runtime validation still applies.
- `control.schema.json`: generated from the installed runtime's actual command validator. This is the member backend contract, **not** a POST endpoint on the publisher site.
- `alerts.schema.json` and `docs/provider-contract.md`: the implemented Overnight Options snapshot and signed callback contract. More providers require working adapters and full validation, not arbitrary URLs.
- `strategies.json`: implemented strategies and their supported execution policies. Only Overnight Options is currently implemented; do not display future strategies as available.
- `instructions.json`: ordered steps, required approvals, trusted destinations and links to operations/recovery instructions.

Use the CLI from the member installation for sensitive operations. It reads the private control token without putting it in shell arguments. Its `UTA_URL` must be the member's runtime, never the instructions site. A syntactically valid command does not override ownership, readiness, revision or activation gates.

## Updates

The source bundle is for a **new empty installation**. It is not an automatic updater. For an existing bot, read [operations.md](operations.md), pause and reconcile, create a private encrypted backup, inspect changes against the pinned release, preserve `.local/` and the complete remote ledger/namespace, and get approval before changing code or deployment. Never start a second live installation using the same credentials and old state. This static deployment publishes its current release only; save the verified bundle privately if you need it later. An older release URL may disappear after a publisher deployment.

Publisher-only commands such as `site:build` are not part of member setup; the installation bundle deliberately excludes the website and its build dependencies.
