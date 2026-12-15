# Publisher instructions site on AWS Amplify

This is the public software/instructions publisher, not the member trading deployment. The React/Next.js app is at `apps/agent-site`. It exports static files only, with an instructions homepage and blank not-found page. There are no Server Actions, POST handlers, databases, broker calls, member sessions, forms or analytics. Agents configure the member-owned runtime through its separate authenticated CLI/API.

## Repository roles

Keep AWS Amplify connected to the private publisher repository for the hosted instructions frontend. User-facing source links point to the public [michaelarroz/trade](https://github.com/michaelarroz/trade) bot repository. These are separate remotes: `origin` for the public project and `publisher` for the Amplify source. Publishing to one does not update the other.

The current publisher build retains the runtime source as input for its verified installation bundle and schemas; Amplify serves only `apps/agent-site/out/`. The trading runtime is never executed by the publisher. Do not delete the bundle inputs or move the Amplify connection when updating public GitHub links.

## Build and verify

Use Node.js 22.23+ at the repository root:

```sh
npm ci
npm ci --prefix apps/agent-site
NEXT_TELEMETRY_DISABLED=1 npm run site:build
npm run site:test
npm --prefix apps/agent-site run test:installation
npm run secret-scan
```

The generated deployment artifact is `apps/agent-site/out/`. Only this folder is uploaded. `public/`, `.next/` and `out/` are ignored. Source bundles use a strict set of source/documentation roots; they never package `.local/`, credentials, `.git/`, node_modules, build output or the publisher web app. The bundle contains a locked npm dependency manifest, all runtime source, tests, CLI, configuration examples and self-contained documentation. Generated configuration/control/alert contracts must remain consistent with the runtime. Releases are identified by SHA-256 over the source inventory, installer and API generator.

The public installer is plain Node.js and requires no Git. It verifies the downloaded bundle, refuses unsafe paths/symlinks or a nonempty destination, and extracts source only. It does not install dependencies or enable trading.

Run `npm --prefix apps/agent-site run preview` to inspect the static output locally at `http://127.0.0.1:3100`. This local development server is not the production deployment. The network installer requires HTTPS; tests exercise extraction separately without live broker/provider traffic.

## Amplify configuration

The root `amplify.yml` declares a monorepo application with `appRoot: apps/agent-site`, repository-root build commands and `baseDirectory: apps/agent-site/out`. Use Amplify **static/WEB hosting**, not SSR/WEB_COMPUTE. No Lambda or Amplify data/auth backend is needed. The Next.js version used by this static export does not depend on Amplify's Next.js SSR compute support.

When the owner explicitly authorizes deployment:

1. Connect the private publisher repository and the intended branch in Amplify. Choose the monorepo folder `apps/agent-site`; confirm `AMPLIFY_MONOREPO_APP_ROOT=apps/agent-site`. The repository can remain private; authorize Amplify to read it. Members use the public instructions site and do not need repository access.
2. Use the checked-in `amplify.yml`. Set `NEXT_TELEMETRY_DISABLED=1` in build environment variables. Never add member/provider/broker credentials or a member `CONTROL_TOKEN` to this app. Choose the AWS account/region and review hosting/build costs with the owner; do not assume free hosting.
3. Ensure the platform is static `WEB`, and the artifact is **out**, not `.next`. If automatic framework detection selects SSR, correct that before deployment. The complete prebuilt `out` artifact can alternatively be deployed as a static Amplify app without connecting Git; members never use Git in either case.
4. Apply the checked-in `customHttp.yml` headers. Monorepo header configuration must be checked in Amplify's custom headers settings. Do not add an SPA catch-all rewrite to `/index.html`: missing JSON/release paths must stay 404, not return the homepage with 200. Preserve `.well-known` files and native JSON/JavaScript MIME types.
5. Keep public access to the static GET resources. Robots exclusion and the absence of login do not authenticate users or prevent browsers from reading the files. The site is intentionally public; do not put private data anywhere in its artifact. The service offers read-only HTTP resources, not MCP tool calls; do not advertise `/mcp` or invent OAuth for it.
6. Review ordinary hosting access logs and retention. Application code collects no member data, but AWS/CDN request metadata may exist. Avoid third-party analytics and do not solicit account information in query strings.

Validate after deployment: instructions at `/`; JSON 200 at `/api/v1/manifest.json`; all pinned resource checksums match; `/control`, `/webhooks/trade-alerts`, `/mcp` and unknown resource paths are absent. Requests must never return member/account data. Test fresh API installation using the HTTPS URL in an empty member-controlled development folder using internal mocked checks only, with trading paused and disabled. This local build does not establish that Amplify has been configured or deployed.

Run `npm --prefix apps/agent-site run verify:deployment -- https://YOUR_SITE` after publishing. This read-only check downloads every pinned resource, verifies checksums and bundle paths, checks homepage guide links, and rejects redirects or a homepage fallback for missing endpoints. It never deploys, executes downloaded software, or sends credentials. Standalone license links use `LICENSE.txt` because Amplify redirects extensionless paths to directories; the installed source still uses the standard `LICENSE` filename.

## Public endpoints

| Path | Content |
|---|---|
| `/` | Instructions homepage and public bot source links |
| `/llms.txt` | Agent discovery and trust/ownership boundaries |
| `/.well-known/agent-instructions.json` | Discovery pointer |
| `/api/v1/manifest.json` | Latest release, pinned URLs, checksums and requirements |
| `/api/v1/instructions.json` | Setup workflow and configuration instructions |
| `/api/v1/strategies.json` | Implemented strategy catalog |
| `/api/v1/config.schema.json` | Configuration JSON Schema |
| `/api/v1/control.schema.json` | Member runtime command JSON Schema |
| `/api/v1/alerts.schema.json` | Implemented provider snapshot JSON Schema |
| `/api/v1/openapi.json` | Public read-only API description |
| `/api/v1/releases/RELEASE_ID/manifest.json` | Exact release manifest |
| `/api/v1/releases/RELEASE_ID/install.mjs` | Inspectable Node.js source installer |
| `/api/v1/releases/RELEASE_ID/installation.json` | Complete source bundle with per-file hashes |
| `/api/v1/releases/RELEASE_ID/docs/...` | Pinned member guides |

Use the manifest's actual release paths. The latest aliases may change; agents must pin one manifest and verify downloads. Old release URLs are not retained automatically; a missing pinned release is a stop condition. Publishing a new site does not update member installations.

## Member handoff

Once deployed, send the member this text with the actual origin substituted:

> Use https://YOUR_SETUP_SITE/llms.txt to install and configure my personal trading bot. Fetch the API manifest, pin its release, verify the installer and download the installation through the API; do not require Git or GitHub. Ask one plain-language question at a time. Keep credentials and configuration in my own installation. Keep trading inactive until I review and explicitly approve my settings and live activation.

The complete prompt is [member-agent-prompt.txt](member-agent-prompt.txt). Read [API installation](api-install.md) for integrity, installation, operation and update rules.

References: [Next.js static exports](https://nextjs.org/docs/app/guides/static-exports), [Amplify static Next.js build settings](https://docs.aws.amazon.com/amplify/hosting/userguide/deploy-nextjs-app.html), [Amplify monorepos](https://docs.aws.amazon.com/amplify/hosting/userguide/monorepo-configuration.html).
