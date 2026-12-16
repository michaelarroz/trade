import { z } from 'zod';
import { Coordinator } from './coordinator.js';
import { type Config, configSchema, masked, requireThat, safeError } from './model.js';
import { readBounded, verifyWebhook, digest } from './providers/alert-api.js';
import { strategyRegistry } from './strategies/registry.js';
import { backup, restore } from './runtime/archive.js';
import { handleAgentRequest, isAgentPath, type AgentSecrets } from './agent/http.js';
import { historyPage, historyQuery } from './alert-history.js';

export const commandSchema = z.discriminatedUnion('command', [
  historyQuery.extend({ command: z.literal('alert-history') }),
  z.object({ command: z.enum(['status', 'diagnostics', 'latest-alerts', 'working-orders', 'fills', 'export', 'strategies',
    'backup', 'prepare-live', 'deactivate-live', 'provider-check', 'calendar-check', 'baseline', 'recover', 'pause', 'resume', 'upgrade', 'uninstall']) }).strict(),
  z.object({ command: z.literal('restore'), archive: z.unknown(), confirm: z.literal('RESTORE INTO EMPTY INSTALLATION') }).strict(),
  z.object({ command: z.literal('activate-live'), proposalId: z.string().uuid(), confirmation: z.literal('ENABLE LIVE TRADING') }).strict(),
  z.object({ command: z.enum(['configure', 'preview']), config: configSchema, expectedRevision: z.number().int().positive() }).strict(),
  z.object({ command: z.literal('quantities'), SPX: z.number().int().min(0), RUT: z.number().int().min(0), expectedRevision: z.number().int().positive() }).strict(),
  z.object({ command: z.literal('cancel'), intentId: z.string().min(1).max(1000) }).strict(),
]);
export type Command = z.infer<typeof commandSchema>;
function redactedConfig(c: Config) { return { ...c, accountId: masked(c.accountId) }; }
export function readiness(config?: Config) {
  return { simulationMechanicsAvailable: true, liveExecutionAvailable: true,
    liveReady: config?.mode === 'LIVE' && config.liveEnabled, liveEnabled: config?.liveEnabled ?? false,
    paused: config?.paused ?? true,
    blockers: config?.mode === 'LIVE' && config.liveEnabled ? [] : ['MEMBER_LIVE_CONFIGURATION_AND_ACTIVATION_REQUIRED'],
    limitations: ['NO_AUTOMATED_EARLY_EXIT', ...(config?.broker === 'tastytrade' ? ['TASTYTRADE_PARTIAL_FILLS_STOP_REPRICING'] : []),
      'UNCERTAIN_BROKER_SUBMISSIONS_REQUIRE_RECONCILIATION_NEVER_BLIND_RETRY'],
  };
}
export async function control(engine: Coordinator, raw: unknown, controlToken = ''): Promise<unknown> {
  const command = commandSchema.parse(raw);
  if (command.command === 'alert-history') return engine.store.atomic(tx => historyPage(tx, { after: command.after, limit: command.limit }));
  if (command.command === 'backup') return backup(engine.store, controlToken);
  if (command.command === 'restore') return restore(engine.store, controlToken, command.archive);
  if (command.command === 'calendar-check') return engine.checkCalendar();
  if (command.command === 'provider-check') return engine.checkProvider();
  if (command.command === 'prepare-live') return engine.prepareLive();
  if (command.command === 'activate-live') return redactedConfig(await engine.activateLive(command.proposalId, command.confirmation));
  if (command.command === 'deactivate-live') return redactedConfig(await engine.deactivateLive());
  if (command.command === 'strategies') return Object.entries(strategyRegistry).map(([id, s]) => ({ id, label: s.label, executionModes: s.setup.execution }));
  if (command.command === 'configure' || command.command === 'preview') {
    if (command.command === 'preview') return { proposed: redactedConfig(command.config), readiness: readiness(command.config),
      effect: 'Future unclaimed intents only; existing allocations and positions are unchanged.' };
    return redactedConfig(await engine.configure(command.config, command.expectedRevision));
  }
  if (command.command === 'quantities') {
    const config = await engine.config();
    return { config: redactedConfig(await engine.configure({ ...config, liveEnabled: false, paused: config.mode === 'LIVE' ? true : config.paused,
      strategySettings: { ...config.strategySettings, quantities: { SPX: command.SPX, RUT: command.RUT } } }, command.expectedRevision)),
      effect: 'Future unclaimed intents only; zero does not cancel an order or close a position.' };
  }
  if (command.command === 'pause' || command.command === 'resume') return redactedConfig(await engine.pause(command.command === 'pause'));
  if (command.command === 'baseline') { await engine.baseline(); return { baselined: true, ordersPlaced: 0 }; }
  if (command.command === 'recover') { await engine.recovery(); return { queued: true }; }
  if (command.command === 'cancel') { await engine.cancelOwned(command.intentId); return { cancellationQueued: true, confirmed: false }; }
  if (command.command === 'upgrade') return { schemaVersion: 2, migrationRequired: true, instruction: 'Schema-v1 installations cannot be upgraded in place. Preserve the existing runtime and ledger; read docs/operations.md before any migration.' };
  if (command.command === 'uninstall') return { deleted: false, instruction: 'Pause; reconcile or explicitly cancel working orders; export; then follow docs/operations.md. Filled positions remain at the broker.' };
  const s = await engine.snapshot();
  const intents = s.intents.map(i => ({ ...i, config: redactedConfig(i.config), order: { ...i.order, accountId: masked(i.order.accountId) },
    // The storage identifier includes the account; ordinary output uses an opaque digest below.
  }));
  const idMap = new Map<string, string>();
  for (const i of intents) { const id = await digest(i.id); idMap.set(i.id, id); i.id = id; }
  const publicState = { ...s, config: redactedConfig(s.config), intents,
    tasks: s.tasks.map(t => ({ ...t, id: t.intentId ? `${t.kind}:${idMap.get(t.intentId) ?? 'unknown'}` : t.id,
      intentId: t.intentId ? idMap.get(t.intentId) : undefined })), deadLetters: s.deadLetters.map(() => ({ requiresReview: true })), readiness: readiness(s.config) };
  if (command.command === 'latest-alerts') return { latest: s.latest, authoritativeForNewEntry: false };
  if (command.command === 'working-orders') return intents.filter(i => !['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'BLOCKED'].includes(i.state));
  if (command.command === 'fills') return intents.flatMap(i => i.orders.filter(o => o.filled > 0).map(o => ({ intentId: i.id, ...o,
    broker: i.config.broker, account: i.config.accountId, symbol: i.alert.symbol, expirationDate: i.alert.expirationDate,
    requestedContracts: i.order.quantity, quantityUnit: 'FOUR_LEG_SPREADS', priceUnit: 'OPTION_POINTS_PER_SPREAD',
    orderType: i.config.strategySettings.pricing.kind === 'MARKET' ? 'MARKET' : 'LIMIT',
    simulated: i.config.mode === 'SIMULATION' })));
  if (command.command === 'diagnostics') return { diagnostic: s.diagnostic, notices: s.notices, pendingTasks: s.tasks.length, deadLetters: s.deadLetters.length, readiness: readiness(s.config) };
  return publicState;
}
export interface ReceiverSecrets extends AgentSecrets { controlToken: string; webhookSecret: string; webhookId: string; }
async function authenticated(request: Request, expected: string): Promise<boolean> {
  if (expected.length < 32) return false;
  const actual = request.headers.get('authorization') ?? '';
  const a = await digest(actual), b = await digest(`Bearer ${expected}`);
  let difference = 0;
  for (let n = 0; n < a.length; n++) difference |= a.charCodeAt(n) ^ b.charCodeAt(n);
  return difference === 0;
}
export async function handleRequest(request: Request, engine: Coordinator, secrets: ReceiverSecrets, now = Date.now()): Promise<Response> {
  try {
    const url = new URL(request.url);
    if (isAgentPath(url.pathname)) return handleAgentRequest(request, engine, secrets, now);
    requireThat(!url.search && !url.hash, 'QUERY_NOT_ALLOWED');
    if (url.pathname === '/health' && request.method === 'GET') {
      const config = await engine.config();
      return Response.json({ service: 'universal-trade-agent', mode: config.mode, liveEnabled: config.liveEnabled, paused: config.paused });
    }
    if (url.pathname === '/webhooks/trade-alerts' && request.method === 'POST') {
      const { body, hash } = await verifyWebhook(request, secrets.webhookSecret, secrets.webhookId, now);
      const receipt = await engine.receive(body, hash);
      return Response.json(body.type === 'webhook.challenge' ? { challenge: body.challenge } : { accepted: true, ...receipt });
    }
    if (url.pathname === '/control' && request.method === 'POST') {
      if (!await authenticated(request, secrets.controlToken)) return Response.json({ error: 'UNAUTHORIZED' }, { status: 401 });
      const command = commandSchema.parse(JSON.parse(await readBounded(request, 8 * 1024 * 1024)));
      if (command.command === 'cancel') {
        const match = (await engine.snapshot()).intents;
        const found = (await Promise.all(match.map(async i => ({ i, hash: await digest(i.id) })))).find(v => v.hash === command.intentId);
        requireThat(found, 'BOT_INTENT_NOT_FOUND'); command.intentId = found.i.id;
      }
      return Response.json(await control(engine, command, secrets.controlToken));
    }
    return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  } catch (e) { return Response.json({ error: safeError(e) }, { status: 400 }); }
}
