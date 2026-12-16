# One private setup window

For a new member connecting both a broker and an alert feed, use one local window. The setup agent starts `npm run cli -- connection-setup tradier` in the existing installation and opens the returned local URL on the same computer. Do not ask the member to open multiple credential pages. The public website and hosted runtime do not receive this form.

The member sees their broker's masked credential fields first. After they click **Save and wait for agent**, the same window shows **Saved. Wait for your agent.** There is no Next button. Tell them to keep the window open and not proceed until instructed. Do not inspect or screenshot a populated form.

The CLI stays running and emits a value-free progress event for each saved step. Saving is not connection verification. The setup agent performs the authorized checks and asks the next required member question in chat. When ready, it tells the member to continue and runs the corresponding command below from a second terminal in the same installation. The waiting page automatically loads the next step at the same local address.

| Saved step | Agent work before advancing | Command |
| --- | --- | --- |
| Broker | Run `npm run cli -- tradier-accounts` for masked choices. Ask the member to select an ending, even for a single account. Run `npm run cli -- select-tradier LAST_FOUR` only after selection. This rechecks the profile and balance access, then saves only the paused draft. Stop on missing or ambiguous endings. Never guess or request a full account number in chat. Explain any permission/readiness limits. Do not place test orders. | `npm run cli -- connection-setup-next broker` |
| Provider | Run `npm run cli -- check-feed description`. Wait until its `nextFetchAt`, then run `npm run cli -- check-feed snapshot`. These read-only checks use the saved credentials before hosting. They do not baseline alerts or verify webhook delivery. Explain remaining hosting and webhook steps. Do not treat stored credentials as a verified webhook. | `npm run cli -- connection-setup-next provider` |

The second input step is the provider's complete private connection block from [provider handoff](provider-handoff.md). It includes the key and fixed API URLs. After that save the page waits again; only the setup agent can release it to the final confirmation. The member does not choose when to move ahead. Account/settings decisions still belong to the member, and the agent never grants live approval for them.

The agent's advance token is kept in `.local/connection-setup-session.json` with private file permissions. Never print it or put it in chat or a URL. `connection-setup-next` reads it internally and can advance only the matching saved step. The browser does not receive it. Duplicate/out-of-order requests fail. Each input step gets a new CSRF value. The temporary control file is removed when the window finishes, expires or is closed through the CLI.

Each step has ten minutes; the agent's advance starts a fresh ten-minute period. Reloading the waiting page does not submit credentials again. After final confirmation the local server stops, and the confirmation remains visible in the same tab. If the window expires, check which steps were saved before reopening anything. A terminated process can leave the private session file behind: verify that its loopback server is no longer running before removing only that session file and restarting. Never reset the installation or ledger.

If a connection was already completed, skip it rather than requesting credentials again. The single-purpose `provider-import` and `broker-import` commands remain available for a missing initial connection. Different existing credentials require a separate reviewed private replacement workflow; none of these initial setup commands silently overwrite them. Importing does not upload credentials, register/replace a webhook, choose an account, change trading settings or activate trading.

Use the local coding agent for this initial window. A remote coding sandbox or a different phone cannot reach its loopback address. After setup, the member's hosted bot operates independently and the connected phone agent handles routine controls. That does not make the local credential-entry window a hosted page.
