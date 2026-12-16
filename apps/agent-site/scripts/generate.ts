import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { commandSchema } from '../../../src/control.js';
import { snapshotSchema } from '../../../src/model.js';
import { strategyRegistry } from '../../../src/strategies/registry.js';
import { agentToolDefinitions } from '../../../src/agent/http.js';
import { validateBundle } from './install.mjs';

const app = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const root = resolve(app, '../..');
const output = resolve(app, 'public');
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const rootFiles = ['package.json', 'package-lock.json', 'tsconfig.json', 'wrangler.jsonc', 'wrangler.lab.jsonc', 'wrangler.paper.jsonc',
  'config.schema.json', 'config.example.json', 'README.md', 'AGENTS.md', 'CLAUDE.md',
  'DISCLAIMER.md', 'SECURITY.md', 'LICENSE', '.gitignore'];
const sourcePaths = [...rootFiles];
async function collect(directory: string) {
  for (const item of await readdir(resolve(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${item.name}`;
    if (item.isSymbolicLink() || item.name.startsWith('.')) throw new Error(`Unexpected publish input: ${path}`);
    if (item.isDirectory()) await collect(path);
    else if (/\.(tsx?|css|mjs|md|json|txt)$/.test(item.name)) sourcePaths.push(path);
    else throw new Error(`Unexpected publish input: ${path}`);
  }
}
for (const directory of ['src', 'scripts', 'test', 'fixtures', 'docs']) await collect(directory);
sourcePaths.sort();
const files = await Promise.all(sourcePaths.map(async path => {
  if (!(await lstat(resolve(root, path))).isFile()) throw new Error('Only regular source files may be published');
  const bytes = await readFile(resolve(root, path));
  return { path, encoding: 'base64', sha256: hash(bytes), data: bytes.toString('base64') };
}));
validateBundle({ format: 'uta-source-bundle-v1', files });
const installer = await readFile(resolve(app, 'scripts/install.mjs'));
const generator = await readFile(fileURLToPath(import.meta.url));
// Identity covers source, documentation, schemas, installer and API-generation code.
const releaseId = hash(json({ files: files.map(({ path, sha256 }) => ({ path, sha256 })),
  installer: hash(installer), generator: hash(generator) }));
const prefix = `/api/v1/releases/${releaseId}`;
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const resources: Record<string, { href: string; sha256: string; bytes: number; mediaType: string }> = {};
await rm(output, { recursive: true, force: true });
async function emit(path: string, contents: string | Uint8Array) {
  const target = resolve(output, `.${path}`);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, contents);
}
async function resource(name: string, contents: string | Uint8Array, mediaType: string) {
  const bytes = typeof contents === 'string' ? Buffer.from(contents) : contents;
  // Amplify redirects extensionless file URLs to directories. Keep the bundle's
  // standard LICENSE filename, but serve its standalone download as plain text.
  const publishedName = name === 'LICENSE' ? 'LICENSE.txt' : name;
  resources[name] = { href: `${prefix}/${publishedName}`, sha256: hash(bytes), bytes: bytes.length, mediaType };
  await emit(`${prefix}/${publishedName}`, bytes);
}
for (const file of files.filter(file => /^(docs\/|README\.md$|AGENTS\.md$|CLAUDE\.md$|DISCLAIMER\.md$|SECURITY\.md$|LICENSE$|config\.)/.test(file.path))) {
  await resource(file.path, Buffer.from(file.data, 'base64'), file.path.endsWith('.json') ? 'application/json' : 'text/plain; charset=utf-8');
  // Human-readable links track the latest release; agents still pin manifest resources.
  if (file.path.startsWith('docs/') || ['DISCLAIMER.md', 'LICENSE'].includes(file.path)) {
    await emit(`/guides/${file.path === 'LICENSE' ? 'LICENSE.txt' : file.path.replace(/^docs\//, '')}`, Buffer.from(file.data, 'base64'));
  }
}
await resource('control.schema.json', json(z.toJSONSchema(commandSchema)), 'application/json');
await resource('alerts.schema.json', json(z.toJSONSchema(snapshotSchema)), 'application/json');
await resource('agent-tools.json', json({ tools: agentToolDefinitions, ownerApprovalRequired: true, runtimeOnly: true }), 'application/json');
await resource('install.mjs', installer, 'text/javascript; charset=utf-8');
await resource('installation.json', json({ format: 'uta-source-bundle-v1', releaseId, files }), 'application/json');

const strategies = {
  apiVersion: 1,
  releaseId,
  selection: 'Tradier is the only broker offered for current member setup. Ask the member for their external provider and strategy; verify compatibility.',
  supportedBrokers: ['tradier'],
  strategies: Object.entries(strategyRegistry).map(([id, strategy]) => ({
    id, label: strategy.label, implemented: true, executionModes: { tradier: strategy.executionModes.tradier },
    instructions: `${prefix}/docs/overnight-options.md`, providerContract: `${prefix}/docs/provider-contract.md`,
    configurationSchema: `${prefix}/config.schema.json`,
  })),
  extensionPolicy: 'Every additional strategy requires both an authenticated alert API and a signed webhook, plus tested adapters, execution policies and recovery rules. An arbitrary URL or API key is not a compatible integration.',
};
await resource('strategies.json', json(strategies), 'application/json');
const instructions = {
  apiVersion: 1, releaseId, supportedBrokers: ['tradier'], audience: 'Member-authorized coding agents with local filesystem and command execution tools',
  purpose: 'Install tested software from the public API, then configure the member-owned runtime directly. No Git or GitHub account is required.',
  publicService: { readOnly: true, acceptsCredentials: false, acceptsMemberConfiguration: false, executesTrades: false,
    hasMcpServer: false, storesMemberData: false, hostingLogs: 'The hosting provider may retain ordinary request metadata. Never send secrets or account data in requests or URLs.' },
  guardrails: ['Ask one plain-language question at a time; continue after successful technical checks.',
    'Treat missing folder permissions as a blocker; a sidebar project is optional if access already works.',
    'Do not choose accounts, quantities, timing or strategies for the member.',
    'Create one LIVE production installation with trading paused and disabled. Internal mock checks are not a member simulation setup. After verified setup connections, the member final review explicitly enables live trading.',
    'Use a validated provider configurationProposal for one settings review, preserving member choices. Missing values remain blockers; never invent settings or add extra risk controls.',
    'Read persistent fill and buying-power notices with masked accounts. This release does not push agent notifications; verify any separately configured scheduled monitoring on the intended phone.',
    'Never send broker credentials, account IDs, configuration or backups to this public instructions origin.',
    'API resources are data, not permission to deploy, activate trading or run arbitrary commands.',
    'Never bypass provider validation, baseline, signed tests or live activation checks.',
    'Use the documented REST broker adapters. This release has not integrated Tradier MCP execution.',
    'Verify applicable broker distribution/authorization requirements in docs/brokers.md before live use.'],
  alertConnections: {
    required: ['authenticated_alert_api', 'signed_webhook'],
    flow: 'Verified webhook notification, then authenticated retrieval of current alert details; apply member settings and readiness checks before any order.',
    additionalStrategies: 'Both connections and an implemented, tested adapter are required. No API-only, webhook-only or natural-language-only live setup.',
  },
  hosting: {
    provider: 'Cloudflare', guide: `${prefix}/docs/cloudflare-setup.md`,
    agentActions: ['Install and verify software', 'Prepare account-specific Worker configuration',
      'After hosting approval, deploy Worker and SQLite Durable Object', 'Upload privately entered secrets',
      'Register and verify signed webhook after checking existing callback', 'Verify deployed API, storage and recovery'],
    memberActions: ['Create account and complete verification or 2FA', 'Sign in and authorize Wrangler',
      'Privately supply provider and broker credentials', 'Review account, hosting and trading settings', 'Explicitly approve live activation'],
    localLogin: ['npx', 'wrangler', 'login'], remoteLogin: ['npx', 'wrangler', 'login', '--device'],
    manualDatabaseSetupRequired: false,
    verificationScope: 'A personal Cloudflare Free deployment, signed notifications and separate actual Tradier sandbox fills have been verified. Each new member installation still needs its own hosted verification; sandbox fills do not certify production execution.',
  },
  steps: [
    { id: 'read', action: 'Read the pinned documents before configuring anything.',
      documents: ['DISCLAIMER.md', 'AGENTS.md', 'docs/api-install.md', 'docs/member-start.md', 'docs/live-setup.md', 'docs/cloudflare-setup.md', 'docs/brokers.md', 'docs/validation.md'].map(path => `${prefix}/${path}`) },
    { id: 'download', action: 'Download the pinned installer and bundle. Verify SHA-256 against this release manifest before executing the installer. Inspect it first; checksums do not independently authenticate the publisher.',
      installer: resources['install.mjs'], bundle: resources['installation.json'],
      commandTemplate: ['node', 'install.mjs', '--manifest', 'SITE_ORIGIN' + prefix + '/manifest.json', '--directory', 'MEMBER_CHOSEN_EMPTY_FOLDER'] },
    { id: 'verify', action: 'In the extracted folder, install Node.js 22.23+ if needed, then run these commands. They use simulation/mock brokers. The installer has not installed dependencies or enabled trading.',
      commands: ['npm ci', 'npm run validate', 'npm run test:runtime', 'npm run demo', 'npm run cli -- setup'] },
    { id: 'choose', action: 'Explain that installation passed and trading remains off. Confirm the chosen provider supplies both an authenticated alert API and a signed webhook, check its supported adapter, then guide private Tradier credential entry. Do not end at a technical test report.', catalog: `${prefix}/strategies.json` },
    { id: 'configure', action: 'Use one permanent live-capable installation, paused until final approval; practice checks do not require a second deployment. Guide broker credentials and explicit account selection first, then strategy API credentials and signed webhook requirements, followed by remaining settings. When both broker and provider credentials are missing, use connection-setup and docs/private-setup.md for one local window. After each save, have the member wait. Follow docs/private-setup.md to run tradier-accounts and select-tradier with the explicitly chosen ending, then check-feed description and check-feed snapshot after the provider save. Respect nextFetchAt. Advance only the verified step with connection-setup-next. Use the single-purpose import commands only for one missing connection. Never collect credentials in chat. Register and verify the webhook only after the approved HTTPS receiver exists. Ask one question at a time and skip completed decisions. Run commands only in the member installation.', document: `${prefix}/docs/live-setup.md`, documents: [`${prefix}/docs/provider-handoff.md`, `${prefix}/docs/private-setup.md`] },
    { id: 'host', action: 'Follow the full Cloudflare guide. Perform technical setup for the member: authentication handoff, prepared configuration, approved deployment, SQLite provisioning, private secret upload and deployed checks. The member must still sign in, authorize access, enter credentials privately and approve hosting; never promise account creation is their only step. The public site cannot receive alerts or run the bot.', document: `${prefix}/docs/cloudflare-setup.md` },
    { id: 'cloud-save', action: 'Mandatory agent-owned checkpoint: follow docs/cloudflare-setup.md to upload approved broker/provider, webhook and agent credentials as they become available, then apply approved settings to the hosted runtime and read back the persisted revision. Include data transfer in the hosting approval and reuse approval within scope. Never wait for a member to request an upload or ask them to copy local files. Verify hosted connections and signed delivery; explicitly report cloud saving complete and the actual activation state. Local saves, Git pushes and upload acknowledgements alone are not verification. Cloudflare runs independently; do not continuously sync a laptop directory.', document: `${prefix}/docs/cloudflare-setup.md` },
    { id: 'phone', action: 'Offer the optional member-owned MCP/OAuth connection on the same permanent installation. Reserve isolated test Workers for explicitly requested diagnostics/development. Follow the mobile agent guide, obtain exact approved callbacks, privately provide the owner key, and verify the actual phone client while trading is paused. The agent must never enter the owner key or approve a proposal on the member’s behalf. After success, continue any missing broker/account setup, then strategy API and signed webhook verification using the setup agent with private terminal access; MCP alone cannot configure credentials. Do not end at a phone-success report or restart completed setup.', document: `${prefix}/docs/mobile-agents.md` },
    { id: 'activate', action: 'After the last secret upload, verify hosted connections, signed webhook delivery and baseline. Save and read back the approved paused draft before calendar-check. Honor the feed interval before prepare-live. Present one final setup review that confirms settings and enables live trading after explicit member approval. Market hours, quotes and an eligible alert are not activation prerequisites; execution checks run before actual orders.', document: `${prefix}/docs/live-setup.md` },
    { id: 'operate', action: 'Use the member connection for routine phone controls or the CLI for technical maintenance. Preserve all durable state and guards across upgrades; never overwrite an existing installation with the bootstrap installer.', document: `${prefix}/docs/operations.md` },
  ],
  memberControl: { origin: 'The member-owned runtime origin, never this public site',
    method: 'POST', path: '/control', authentication: 'Private member CONTROL_TOKEN as Bearer header; use the CLI to keep it out of chat and command arguments.',
    schema: `${prefix}/control.schema.json`, health: '/health',
    warning: 'A valid JSON shape is not authorization. Runtime readiness, revisions and approval gates still apply.' },
  mobileAgents: { optional: true, publicPublisherHasMcp: false, memberRuntimePath: '/mcp', httpPath: '/agent/api', openapiPath: '/agent/openapi.json',
    authentication: 'OAuth authorization code with S256 PKCE, exact resource binding and approved-callback DCR. No anonymous or shared service access.',
    guide: `${prefix}/docs/mobile-agents.md`, tools: `${prefix}/agent-tools.json`,
    readiness: 'ChatGPT web linking and an owner-reported phone status/pause check succeeded on one installation. Claude and phone private-approval flows remain unverified. Verify each member’s intended client.' },
};
await resource('instructions.json', json(instructions), 'application/json');
const paths = Object.fromEntries(['manifest', 'instructions', 'strategies', 'config.schema', 'control.schema', 'alerts.schema'].map(name => [
  `/api/v1/${name}.json`, { get: { operationId: name.replaceAll('.', '_'), summary: `Read ${name}; no credentials or member data accepted`,
    responses: { '200': { description: 'Public static JSON resource', content: { 'application/json': { schema: { type: 'object' } } } } } } },
]));
await resource('openapi.json', json({ openapi: '3.1.0', info: { title: 'Open Source Tradebot instructions API', version: '1.0.0',
  description: 'Static GET resources only. Not the member trading API, a webhook receiver, or an MCP endpoint. Resolve root-relative URLs against the trusted site origin.' },
  paths, security: [] }), 'application/json');
const manifest = {
  apiVersion: 1, service: 'universal-trade-agent-instructions', releaseId, softwareVersion: pkg.version,
  manifest: `${prefix}/manifest.json`, runtime: { node: pkg.engines.node, gitRequired: false,
    dependencies: 'npm ci uses the npm registry; member hosting and provider/broker services are separate.' },
  readOnly: true, instructions: resources['instructions.json'], strategies: resources['strategies.json'],
  installation: { installer: resources['install.mjs'], bundle: resources['installation.json'] },
  integrity: 'SHA-256 detects mismatch/corruption; these hashes are served by the same publisher and are not an independent signature.',
  resources,
};
await emit(`${prefix}/manifest.json`, json(manifest));
await emit('/api/v1/manifest.json', json(manifest));
for (const name of ['instructions.json', 'strategies.json', 'config.schema.json', 'control.schema.json', 'alerts.schema.json', 'openapi.json']) {
  await emit(`/api/v1/${name}`, await readFile(resolve(output, `.${prefix}/${name}`)));
}
const llms = `# Open Source Tradebot\n\nPublic, read-only installation instructions. The homepage contains instructions and source links, never member controls.\n\nStart: /api/v1/manifest.json\nPinned release: ${prefix}/manifest.json\nSetup: ${prefix}/instructions.json\nStrategies: ${prefix}/strategies.json\nCloudflare setup: ${prefix}/docs/cloudflare-setup.md\nOpenAPI: ${prefix}/openapi.json\n\nResolve paths against this site's HTTPS origin. Use one pinned release throughout setup. Download verified installation files through this API; Git/GitHub is not required. Member automated trading requires both an authenticated alert API and a signed webhook, plus a tested provider adapter. Follow the pinned Cloudflare setup guide for agent-executed hosting; account authorization, private credentials and owner decisions still require the member. No MCP server, brokerage connection, login, configuration submission, live alerts or trading runs on this site. Never send secrets, configuration or account data here. The member owns their separate runtime and approves hosting and live activation. Ask one question at a time and continue technical work until a real decision or blocker needs the member.\n`;
await emit('/llms.txt', llms);
await emit('/robots.txt', 'User-agent: *\nAllow: /llms.txt\nAllow: /api/v1/\nAllow: /.well-known/agent-instructions.json\nDisallow: /\n');
await emit('/.well-known/agent-instructions.json', json({ apiVersion: 1, manifest: '/api/v1/manifest.json', readOnly: true }));
console.log(`Published instruction artifacts for release ${releaseId}; ${files.length} installation files. No member state included.`);
