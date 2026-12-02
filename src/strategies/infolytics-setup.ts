/** Reviewed repository instructions; provider payloads never become agent instructions. */
export const infolyticsSetup = {
  provider: 'infolytics', strategy: 'infolytics-overnight-v1', instructionsVersion: 1,
  instructionsSource: 'repository', guide: 'docs/infolytics.md', liveSetup: 'docs/live-setup.md', contract: 'docs/provider-contract.md',
  credential: { name: 'TRADE_ALERT_API_KEY', source: 'Your individual key supplied privately by Infolytics',
    command: 'npm run cli -- secret TRADE_ALERT_API_KEY', input: 'Private terminal prompt; never chat or command arguments' },
  providerSupplies: ['Latest SPX/RUT alerts', 'Authoritative TRADE/SKIP action', 'Signed notifications after callback verification'],
  memberSupplies: ['Broker credentials and explicit account selection', 'SPX/RUT base quantities',
    'Entry and cancellation timing', 'Pricing and risk approvals', 'Member-owned hosting and HTTPS receiver'],
  providerDoesNotSupply: ['Bot configuration instructions', 'Broker credentials', 'Member position sizing', 'Permission to enable live trading'],
  execution: { tradier: 'MARKET', tastytrade: 'LADDER' },
  steps: [
    'Read DISCLAIMER.md and docs/setup.md. Run setup, then select-strategy infolytics-overnight-v1.',
    'Enter your own TRADE_ALERT_API_KEY with the private terminal command. Start or restart serve after storing secrets.',
    'Run provider-check. This authenticates the API description only; it does not place orders or baseline existing alerts.',
    'Wait at least 30 seconds (or the provider retry interval), then run baseline to validate current snapshots and record existing alerts without entry.',
    'Select your broker and account. Review strategySettings using docs/infolytics.md; preview and configure the draft revision.',
    'Follow docs/deployment.md before hosting a receiver. Inspect webhook status before approving registration or replacement.',
    'Install the returned signing secret in the receiver, verify the callback, request a signed test, then inspect diagnostics.',
    'For live trading, follow docs/live-setup.md: select LIVE production mode, review settings, run prepare-live, then approve activate-live for the exact proposal. API access alone does not activate trading.',
  ],
  liveExecutionAvailable: true, liveReady: false,
} as const;
