# Set up your own trading bot

Copy the setup prompt from the instructions website into a coding agent with terminal, file and browser access, such as Codex desktop or Claude Code. The agent prepares the project folder and follows the published setup guide. You do not need Git, a GitHub account, AWS Amplify, a separate database account or an LLM API key for the running bot.

Current member setup uses **Tradier** and the **Overnight Options** adapter. Choose your own external strategy service that implements the supported authenticated alert API and signed webhook contract. No alert provider is included, affiliated or automatically selected. Other strategies need an implemented, tested adapter as well as both connections; an arbitrary key or URL is not enough.

## What happens during setup

| Step | Your agent handles | You handle |
|---|---|---|
| Install | Download a pinned, checksum-verified bundle; create a dedicated folder; install dependencies and run internal checks | Grant folder/tool access if needed |
| Connect Tradier | Open a private credential window, check access without orders and display masked accounts | Enter your API token privately and select your account |
| Connect your strategy | Keep the same private window, validate the connection block/API contract and prepare webhook registration | Paste your provider's complete connection block privately; wait for the agent before the next step |
| Choose settings | Explain SPX/RUT quantities and same-day allocation; validate the provider's timing/pricing proposal | Choose quantities and review settings; no quantities are selected for you |
| Host | Prepare the Cloudflare Worker and SQLite storage; deploy and upload secrets within your approved scope | Create/sign in to your Cloudflare account, complete verification, authorize access and approve hosting |
| Verify | Read back cloud settings, verify API access, inspect any existing callback, register/test the signed webhook and baseline old alerts | Approve callback registration or replacement when needed |
| Connect a phone agent | Configure your own runtime's MCP/OAuth endpoint and help test status/pause | Authorize the client privately and test it on your intended phone |
| Finish | Present one settings-and-activation review, apply the approved activation, verify hosted status and prepare a private backup | Explicitly confirm that the reviewed setup may trade real money |

The agent asks one question or requests one action at a time and continues technical work between decisions. After saving in the private credential window, **wait for the agent's instruction before continuing**. Never paste keys into a chat. Account signup, private credential entry and your own approvals cannot be completed on your behalf.

Normal setup creates one permanent production installation with trading off until that final review. Internal tests do not require a separate simulation account or a later rebuild. A market-open session or eligible alert is not required to activate; each actual order still passes timing, instrument, quote, preview and duplicate checks. No real-money order is used as a connectivity test.

## After setup

Your own Cloudflare Worker runs the bot and its SQLite database stores settings, work, orders, duplicate guards and alert history. The agent must upload and verify credentials/settings at the documented cloud-save checkpoints. A local save is not a cloud save. Once hosted verification succeeds, your laptop and chat can be closed.

The external service sends a signed webhook notification to your Worker. The Worker saves it, fetches the latest alert details from your configured API, and applies your settings. TRADE is eligibility, not an unconditional order; SKIP blocks new entry. The bot monitors existing orders separately and does not automatically close filled positions early.

Manage status, fills, pauses and supported change proposals through your connected phone agent. Sensitive proposals require your private approval. Credential changes, software upgrades and recovery still need the technical setup agent. ChatGPT web linking and an owner-reported phone status/pause check succeeded on one installation; Claude and phone private-approval flows still need verification. MCP linking alone does not provide push notifications to a dormant chat.

Incoming notifications, processing outcomes and distinct full feed versions actually observed by the bot, including SKIP, have no automatic history expiry. Missing older versions cannot be reconstructed. Cloudflare quotas still apply, and the online full-state backup currently has a 2 MiB plaintext limit; larger installations need a platform/offline backup procedure.

The [optional Tradier paper runner](paper-testing.md) uses a separate sandbox account, Worker and database. It is an explicit virtual-fund experiment, not part of normal member onboarding. Its test-only SKIP override does not change the production bot's policy.

You control your bot and are responsible for deployment, agent changes, execution, sizing and every trade in your accounts. This independent MIT-licensed software provides no financial advice and is not owned or endorsed by a strategy provider or broker. Read the [disclaimer](../DISCLAIMER.md).

Agent reference: [full prompt](member-agent-prompt.txt), [live setup](live-setup.md), [Cloudflare checkpoints](cloudflare-setup.md), [private entry](private-setup.md), [phone agents](mobile-agents.md), [operations](operations.md), [validation](validation.md).
