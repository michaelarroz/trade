import { type Alert, type BrokerOrder, type Calendar, type Config, type OrderArgs, type Snapshot,
  configSchema, defaultConfig, indices, requireThat, Blocked, safeError } from './model.js';
import { type Store, type Task, type Tx, key, schedule } from './storage.js';
import { type Provider, type Webhook, digest } from './providers/alert-api.js';
import type { Broker } from './brokers/types.js';
import { strategyRegistry } from './strategies/registry.js';
import { configurationHash } from './brokers/live.js';
import { fillNotice, noticeFeed, rejectionNotice } from './notices.js';
import { BrokerOrderRejected } from './brokers/rejections.js';
import { easternDate } from './strategies/overnight.js';
import { archiveReceipt, archivedReceipt, archiveSnapshot, initializeHistory, historySummary } from './alert-history.js';

export interface Intent {
  id: string; state: 'CLAIMED' | 'SUBMITTING' | 'UNKNOWN' | 'BLOCKED' | BrokerOrder['status'];
  alert: Alert; config: Config; order: OrderArgs; hash: string; created: number;
  deadline: number; entryDeadline: number; reservation: number; loss: number; fees: number; tick: number;
  orders: BrokerOrder[]; pendingCorrelation?: string; nextCredit?: number; reason?: string;
  lastMutationAt?: number; reconciliations: number; closedAt?: number;
  terminalSignature?: string; terminalObservedAt?: number;
  repricingBlocked?: true;
}
export interface Receipt { body: Webhook; hash: string; received: number; status: 'PENDING' | 'DONE' | 'DEAD'; reason?: string;
  evaluation?: { at: number; generatedAt: string; session: { date: string; next: string } | null;
    alerts: { symbol: string; alert: Pick<Alert, 'eventId' | 'alertDate' | 'expirationDate' | 'action' | 'status'> | null }[] };
}
const namespace = strategyRegistry['overnight-condor-v1'].namespace;
const terminal = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'BLOCKED']);
function guard(a: Alert): string { return key('guard', namespace, a.symbol, a.expirationDate); }
function source(a: Alert): string { return key('source', namespace, a.sourceTradeId); }
async function baselineAlert(tx: Tx, alert: Alert): Promise<void> {
  for (const identity of [guard(alert), source(alert)]) if (!await tx.get(identity)) await tx.put(identity, 'BASELINE');
}
function task(kind: Task['kind'], at: number, intentId?: string): Task {
  return { id: intentId ? `${kind}:${intentId}` : 'signal', kind, at, created: at, attempts: 0, ...(intentId ? { intentId } : {}) };
}
async function saveReceipt(tx: Tx, name: string, receipt: Receipt) {
  await archiveReceipt(tx, receipt);
  await tx.put(name, receipt);
}
export class Coordinator {
  private running = false;
  constructor(readonly store: Store, private provider: Provider, private broker: Broker | ((config: Config) => Broker),
    private calendar: Calendar, private clock: () => number = Date.now) {

  }
  private brokerFor(config: Config): Broker {
    const broker = typeof this.broker === 'function' ? this.broker(config) : this.broker;
    requireThat(broker.simulation === (config.mode === 'SIMULATION'), 'BROKER_MODE_MISMATCH');
    return broker;
  }
  private async refreshCalendar(config: Config): Promise<void> {
    if (config.mode === 'LIVE') {
      const broker = this.brokerFor(config); requireThat(broker.calendar, 'LIVE_CALENDAR_UNAVAILABLE');
      this.calendar = await broker.calendar(this.clock());
      requireThat(!this.calendar.simulationOnly, 'LIVE_CALENDAR_UNAVAILABLE');
    }
  }
  async config(): Promise<Config> { return this.store.atomic(async tx => configSchema.parse(await tx.get('config') ?? defaultConfig)); }
  private async fetchSnapshot(): Promise<Snapshot> {
    const snapshot = await this.provider.fetchSnapshot(this.clock());
    await this.store.atomic(async tx => {
      await initializeHistory(tx, this.clock());
      await archiveSnapshot(tx, snapshot, this.clock());
      await tx.put('latest', snapshot);
    });
    return snapshot;
  }
  async checkCalendar() {
    const config = await this.config();
    requireThat(config.environment === 'production' && config.accountId, 'PRODUCTION_ACCOUNT_REQUIRED');
    const broker = this.brokerFor({ ...config, mode: 'LIVE', paused: true, liveEnabled: false });
    requireThat(broker.calendar, 'LIVE_CALENDAR_UNAVAILABLE');
    const calendar = await broker.calendar(this.clock());
    return { verified: true, timeZone: 'America/New_York', sessions: calendar.sessions, ordersPlaced: 0, liveReady: false };
  }
  async checkProvider() {
    requireThat(this.provider.checkConnection, 'PROVIDER_CHECK_UNAVAILABLE');
    return this.provider.checkConnection(this.clock());
  }
  async prepareLive() {
    const config = await this.config();
    requireThat(config.mode === 'LIVE' && config.paused && !config.liveEnabled && config.accountId &&
      config.strategySettings.timing && config.strategySettings.pricing.kind !== 'UNSET' &&
      Object.values(config.strategySettings.quantities).some(q => q > 0), 'COMPLETE_PAUSED_LIVE_CONFIGURATION_REQUIRED');
    await this.store.atomic(async tx => {
      requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
      requireThat(!(await tx.list({ prefix: 'dead:' })).size, 'DEAD_LETTERS_REQUIRE_REVIEW');
    });
    // Activation verifies setup, not a specific trade or an open market session.
    // Calendar, contract, quote and preview checks remain on every order path.
    requireThat(config.strategySettings.timing.cancelMinutesAfterClose <= 15, 'BROKER_REGULAR_SESSION_REQUIRED');
    const broker = this.brokerFor(config);
    requireThat(!broker.simulation && broker.connect, 'LIVE_CONNECTION_CHECK_REQUIRED');
    await broker.connect();
    await this.fetchSnapshot();
    const checks = { brokerConnected: true, alertApiConnected: true, signedWebhookVerified: true,
      executionChecks: 'Evaluated when an eligible alert is processed; no order preview or fill is implied.' };
    const proposalId = crypto.randomUUID(), expiresAt = this.clock() + 600000;
    const hash = await configurationHash(config);
    await this.store.atomic(async tx => {
      const current = configSchema.parse(await tx.get('config'));
      requireThat(current.revision === config.revision && current.paused, 'CONFIG_CHANGED_DURING_PLAN');
      await tx.put('liveProposal', { proposalId, expiresAt, hash, revision: config.revision });
    });
    return { proposalId, expiresAt: new Date(expiresAt).toISOString(), configurationRevision: config.revision, checks,
      effect: 'Approval enables real automatic entry, repricing and deadline cancellation for this exact configuration. Existing baseline alerts remain consumed.',
      confirmation: 'ENABLE LIVE TRADING', ordersPlaced: 0 };
  }
  async activateLive(proposalId: string, confirmation: string) {
    requireThat(confirmation === 'ENABLE LIVE TRADING', 'LIVE_CONFIRMATION_REQUIRED');
    return this.store.atomic(async tx => {
      const config = configSchema.parse(await tx.get('config'));
      const proposal = await tx.get<{ proposalId: string; expiresAt: number; hash: string; revision: number }>('liveProposal');
      requireThat(proposal && proposal.proposalId === proposalId && proposal.expiresAt > this.clock() &&
        proposal.revision === config.revision && proposal.hash === await configurationHash(config) && config.paused &&
        config.mode === 'LIVE' && !config.liveEnabled, 'LIVE_PROPOSAL_EXPIRED_OR_CHANGED');
      requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
      await tx.put('liveGrant', proposal.hash); await tx.delete('liveProposal');
      const next = { ...config, revision: config.revision + 1, liveEnabled: true, paused: false };
      await tx.put('config', next); await tx.put('liveApproval', { at: this.clock(), hash: proposal.hash, revision: next.revision });
      return next;
    });
  }
  async deactivateLive() {
    return this.store.atomic(async tx => {
      const config = configSchema.parse(await tx.get('config'));
      await tx.delete('liveGrant'); await tx.delete('liveProposal');
      const next = { ...config, revision: config.revision + 1, paused: true, liveEnabled: false };
      await tx.put('config', next); return next;
    });
  }
  async configure(value: unknown, expectedRevision: number): Promise<Config> {
    const requested = configSchema.parse(value);
    requireThat(!requested.liveEnabled, 'USE_EXPLICIT_LIVE_ACTIVATION');
    if (requested.mode === 'LIVE') requireThat(requested.paused, 'CONFIGURE_LIVE_WHILE_PAUSED');
    return this.store.atomic(async tx => {
      const current = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(current.revision === expectedRevision, 'CONFIG_REVISION_CONFLICT');
      const intents = [...(await tx.list<Intent>({ prefix: 'intent:' })).values()];
      const connectionChanged = ['mode', 'broker', 'environment', 'accountId'].some(k => current[k as keyof Config] !== requested[k as keyof Config]);
      if (connectionChanged) requireThat(!intents.some(i => !terminal.has(i.state) ||
        i.config.mode === 'LIVE' && i.orders.some(o => o.filled > 0) && !i.closedAt), 'RECONCILE_BEFORE_CONNECTION_CHANGE');
      await tx.delete('liveGrant'); await tx.delete('liveProposal');
      if (!requested.paused) requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
      const next = { ...requested, revision: current.revision + 1 };
      await tx.put('config', next); return next;
    });
  }
  async pause(paused: boolean, expectedRevision?: number): Promise<Config> {
    return this.store.atomic(async tx => {
      const c = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(expectedRevision === undefined || c.revision === expectedRevision, 'CONFIG_REVISION_CONFLICT');
      if (!paused) {
        requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
        if (c.mode === 'LIVE') requireThat(c.liveEnabled && await tx.get('liveGrant') === await configurationHash(c), 'LIVE_ACTIVATION_REQUIRED');
      }
      const next = { ...c, paused, revision: c.revision + 1 }; await tx.put('config', next); return next;
    });
  }
  async baseline(): Promise<void> {
    const snapshot = await this.fetchSnapshot();
    await this.store.atomic(async tx => {
      for (const r of snapshot.data) if (r.alert) {
        await baselineAlert(tx, r.alert);
      }
      await tx.put('latest', snapshot); await tx.put('baseline', this.clock());
    });
  }
  async receive(body: Webhook, hash: string): Promise<{ duplicate: boolean }> {
    const now = this.clock();
    return this.store.atomic(async tx => {
      await initializeHistory(tx, now);
      const receiptKey = key('receipt', namespace, body.id);
      const existing = await tx.get<Receipt>(receiptKey) ?? await archivedReceipt(tx, body.id);
      if (existing) { requireThat(existing.hash === hash, 'WEBHOOK_ID_REUSED'); return { duplicate: true }; }
      // Bound the working receipt cache; permanent alert history and trade guards are never pruned.
      const receipts = await tx.list<Receipt>({ prefix: 'receipt:' });
      let retained = receipts.size;
      for (const [k, r] of receipts) if (r.status !== 'PENDING' && now - r.received > 7 * 86400000) { await tx.delete(k); retained--; }
      requireThat(retained < 10000, 'RECEIPT_CAPACITY_REVIEW_REQUIRED');
      const receipt: Receipt = { body, hash, received: now, status: body.type === 'trade_alert.updated' ? 'PENDING' : 'DONE' };
      if (body.type === 'trade_alert.updated') {
        const age = now - Date.parse(body.occurredAt);
        if (age > 3600000 || age < -300000) { receipt.status = 'DEAD'; receipt.reason = 'STALE_NOTIFICATION'; }
        else await schedule(tx, task('signal', now));
      } else if (body.type === 'webhook.test') await tx.put('webhookTest', now);
      await saveReceipt(tx, receiptKey, receipt);
      return { duplicate: false };
    });
  }
  async recovery(): Promise<void> {
    const now = this.clock();
    await this.store.atomic(async tx => {
      await schedule(tx, task('signal', now));
      for (const i of (await tx.list<Intent>({ prefix: 'intent:' })).values()) {
        if (i.state === 'CLAIMED') await schedule(tx, task('submit', now, i.id));
        else if (!terminal.has(i.state)) await schedule(tx, task('reconcile', now, i.id));
        else if (i.config.mode === 'LIVE' && !i.closedAt && i.orders.some(o => o.filled > 0))
          await schedule(tx, task('position', Math.max(now, Date.parse(i.alert.expiresAt) + 3600000), i.id));
      }
    });
  }
  private async finishReceipts(tx: Tx, now: number, status: Receipt['status'], reason?: string) {
    for (const [k, r] of await tx.list<Receipt>({ prefix: 'receipt:' }))
      if (r.status === 'PENDING' && r.received <= now) await saveReceipt(tx, k, { ...r, status, ...(reason ? { reason } : {}) });
  }
  private async signal(started: number): Promise<void> {
    const config = await this.config();
    const snapshot = await this.fetchSnapshot();
    const baselined = await this.store.atomic(tx => tx.get('baseline'));
    if (!baselined) {
      await this.store.atomic(async tx => {
        for (const r of snapshot.data) if (r.alert) await baselineAlert(tx, r.alert);
        await tx.put('baseline', this.clock()); await this.finishReceipts(tx, started, 'DONE', 'BASELINED');
      }); return;
    }
    if (config.paused) {
      await this.store.atomic(tx => this.finishReceipts(tx, started, 'DONE', 'PAUSED')); return;
    }
    if (config.mode === 'LIVE') requireThat(config.liveEnabled && await this.store.atomic(tx => tx.get('liveGrant')) === await configurationHash(config), 'LIVE_ACTIVATION_REQUIRED');
    await this.refreshCalendar(config);
    const evaluatedAt = this.clock();
    const session = this.calendar.sessions.find(s => s.date === easternDate(evaluatedAt));
    const evaluation: NonNullable<Receipt['evaluation']> = { at: evaluatedAt, generatedAt: snapshot.generatedAt,
      session: session ? { date: session.date, next: session.next } : null,
      alerts: snapshot.data.map(({ symbol, alert }) => ({ symbol, alert: alert ? { eventId: alert.eventId,
        alertDate: alert.alertDate, expirationDate: alert.expirationDate, action: alert.action, status: alert.status } : null })) };
    await this.store.atomic(async tx => {
      for (const [k, r] of await tx.list<Receipt>({ prefix: 'receipt:' }))
        if (r.status === 'PENDING' && r.received <= started) await saveReceipt(tx, k, { ...r, evaluation });
    });
    const broker = this.brokerFor(config);
    const policy = strategyRegistry[config.strategy];
    const plan = policy.pair(snapshot, config, this.calendar, this.clock());
    const planId = key('plan', namespace, plan.alerts.SPX.alertDate, plan.alerts.SPX.expirationDate);
    if (await this.store.atomic(tx => tx.get(planId))) {
      await this.store.atomic(tx => this.finishReceipts(tx, started, 'DONE', 'PLAN_ALREADY_FROZEN')); return;
    }
    const prepared: Intent[] = [];
    let available = Infinity;
    for (const index of indices) {
      if (plan.quantities[index] === 0) continue;
      const a = plan.alerts[index];
      const evidence = await broker.preflight(a, config, this.clock());
      const built = policy.construct(a, plan.quantities[index], config, evidence, this.clock(), crypto.randomUUID());
      const preview = await broker.preview(built.order);
      requireThat(Number.isFinite(preview.buyingPower) && preview.buyingPower >= 0 && Number.isFinite(preview.fees) && preview.fees >= 0, 'PREVIEW_UNVERIFIED');
      const window = policy.timing(a, config, this.calendar, this.clock());
      available = Math.min(available, evidence.buyingPower);
      prepared.push({ id: key(namespace, config.broker, config.environment, config.accountId!, index, a.expirationDate),
        state: 'CLAIMED', alert: a, config, order: built.order, hash: await digest(JSON.stringify(built.order)),
        created: this.clock(), deadline: window.cancel, entryDeadline: window.entry,
        reservation: Math.max(built.loss, preview.buyingPower + preview.fees), loss: built.loss,
        fees: Math.max(built.fees, preview.fees), tick: built.tick, orders: [], reconciliations: 0 });
    }
    await this.store.atomic(async tx => {
      const current = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(current.revision === config.revision && !current.paused, 'CONFIG_CHANGED_DURING_PLAN');
      if (await tx.get(planId)) return;
      for (const i of prepared) requireThat(!(await tx.get(guard(i.alert))) && !(await tx.get(source(i.alert))), 'TRADE_ALREADY_CONSUMED');
      const existing = [...(await tx.list<Intent>({ prefix: 'intent:' })).values()];
      // Filled live positions retain their reserve until broker-confirmed absence after expiration.
      const reserved = existing.filter(i => !i.closedAt && (!['CANCELED', 'EXPIRED', 'REJECTED', 'BLOCKED'].includes(i.state) || i.orders.some(o => o.filled > 0)))
        .reduce((sum, i) => sum + i.reservation, 0);
      const total = prepared.reduce((sum, i) => sum + i.reservation, 0);
      if (prepared.length) {
        requireThat(total + reserved <= available, 'COMBINED_BUYING_POWER');
      }
      await tx.put(planId, { ...plan, config, committedAt: this.clock(), simulation: config.mode === 'SIMULATION' });
      for (const i of prepared) {
        await tx.put(guard(i.alert), i.id); await tx.put(source(i.alert), i.id);
        await tx.put(`intent:${i.id}`, i); await schedule(tx, task('submit', this.clock(), i.id));
      }
      await this.finishReceipts(tx, started, 'DONE');
    });
  }
  private async authorize(i: Intent): Promise<void> {
    const c = await this.config();
    requireThat(!c.paused && c.broker === i.config.broker && c.accountId === i.config.accountId && c.environment === i.config.environment, 'PAUSED_OR_CONNECTION_CHANGED');
    requireThat(this.clock() < i.entryDeadline, 'ENTRY_DEADLINE');
    const data = await this.fetchSnapshot();
    const current = data.data.find(r => r.symbol === i.alert.symbol)?.alert;
    requireThat(current && current.action === 'TRADE' && current.sourceTradeId === i.alert.sourceTradeId &&
      current.eventId === i.alert.eventId && JSON.stringify(current.strikes) === JSON.stringify(i.alert.strikes) &&
      current.expirationDate === i.alert.expirationDate, 'SIGNAL_REVISED_OR_DENIED');
    await this.refreshCalendar(i.config);
    const window = strategyRegistry[i.config.strategy].timing(current, i.config, this.calendar, this.clock());
    requireThat(this.clock() >= window.open && this.clock() < window.entry, 'OUTSIDE_ENTRY_WINDOW');
  }
  private async submit(id: string): Promise<void> {
    let i = await this.intent(id);
    if (i.state !== 'CLAIMED') {
      if (!terminal.has(i.state)) await this.store.atomic(tx => schedule(tx, task('reconcile', this.clock(), id)));
      return;
    }
    await this.authorize(i);
    const built = strategyRegistry[i.config.strategy].construct(i.alert, i.order.quantity, i.config, await this.brokerFor(i.config).preflight(i.alert, i.config, this.clock()), this.clock(), i.order.correlation);
    requireThat(await digest(JSON.stringify(built.order)) === i.hash, 'ORDER_ARGUMENTS_CHANGED');
    const preview = await this.brokerFor(i.config).preview(i.order);
    requireThat(Number.isFinite(preview.buyingPower) && preview.buyingPower >= 0 && Number.isFinite(preview.fees) && preview.fees >= 0 &&
      preview.buyingPower + preview.fees <= i.reservation && preview.fees <= i.fees &&
      built.buyingPower >= i.reservation, 'PREFLIGHT_CHANGED');
    const claimed = await this.store.atomic(async tx => {
      const current = await tx.get<Intent>(`intent:${id}`); const c = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(!c.paused && c.broker === i.config.broker && c.environment === i.config.environment && c.accountId === i.config.accountId, 'PAUSED_OR_CONNECTION_CHANGED');
      if (current?.state !== 'CLAIMED') return false;
      requireThat(this.clock() < current.entryDeadline, 'ENTRY_DEADLINE');
      i = { ...current, state: 'SUBMITTING', lastMutationAt: this.clock() };
      await tx.put(`intent:${id}`, i);
      await schedule(tx, task('reconcile', this.clock() + 15000, id));
      await schedule(tx, task('cancel', i.deadline, id)); return true;
    });
    if (!claimed) return;
    try {
      const order = await this.brokerFor(i.config).submit(i.order);
      requireThat(order.id, 'MISSING_ORDER_ID'); await this.record(i.id, order);
    } catch (e) {
      if (e instanceof BrokerOrderRejected) { await this.recordRejectedRequest(i.id, e); return; }
      await this.store.atomic(async tx => { const current = await tx.get<Intent>(`intent:${id}`);
        if (current) await tx.put(`intent:${id}`, { ...current, state: 'UNKNOWN', reason: 'SUBMISSION_OUTCOME_UNCERTAIN' }); });
    }
  }
  private async recordRejectedRequest(id: string, error: BrokerOrderRejected): Promise<void> {
    await this.store.atomic(async tx => {
      const current = await tx.get<Intent>(`intent:${id}`); requireThat(current, 'INTENT_NOT_FOUND');
      const replacement = !!current.pendingCorrelation;
      const correlation = current.pendingCorrelation ?? current.order.correlation;
      await rejectionNotice(tx, current, correlation, this.clock(), error.reason, replacement);
      if (replacement) {
        const next: Intent = { ...current, state: 'UNKNOWN', reason: error.code, repricingBlocked: true };
        delete next.pendingCorrelation; delete next.nextCredit;
        await tx.put(`intent:${id}`, next); await schedule(tx, task('reconcile', this.clock() + 15000, id));
      } else {
        requireThat(current.orders.length === 0, 'REJECTION_OUTCOME_REQUIRES_RECONCILIATION');
        await tx.put(`intent:${id}`, { ...current, state: 'REJECTED', reason: error.code });
      }
    });
  }
  private async record(id: string, order: BrokerOrder): Promise<void> {
    await this.store.atomic(async tx => {
      const i = await tx.get<Intent>(`intent:${id}`); requireThat(i, 'INTENT_NOT_FOUND');
      requireThat(order.id && [i.order.correlation, i.pendingCorrelation, ...i.orders.map(o => o.correlation)].includes(order.correlation), 'ORDER_CORRELATION_MISMATCH');
      requireThat(Number.isInteger(order.quantity) && order.quantity > 0, 'ORDER_QUANTITY_INVALID');
      if (order.correlation === i.order.correlation) requireThat(order.quantity === i.order.quantity, 'ORDER_QUANTITY_MISMATCH');
      if (i.pendingCorrelation === order.correlation) {
        const mutation = await tx.get<{ remaining: number }>(key('mutation', id, order.correlation));
        requireThat(mutation && order.quantity === mutation.remaining, 'REPLACEMENT_QUANTITY_MISMATCH');
      }
      requireThat(Number.isInteger(order.filled) && order.filled >= 0 && order.filled <= order.quantity &&
        (order.fillPrice === null || Number.isFinite(order.fillPrice)), 'FILL_EVIDENCE_INVALID');
      const previous = i.orders.find(o => o.id === order.id);
      requireThat(!previous || order.filled >= previous.filled && order.quantity === previous.quantity, 'FILLS_REGRESSED');
      const orders = previous ? i.orders.map(o => o.id === order.id ? order : o) : [...i.orders, order];
      requireThat(orders.reduce((sum, o) => sum + o.filled, 0) <= i.order.quantity, 'QUANTITY_BUDGET_EXCEEDED');
      const pending = i.pendingCorrelation && i.pendingCorrelation !== order.correlation;
      const last = orders.at(-1)!;
      const incompleteFills = last.status === 'FILLED' && last.filled !== last.quantity;
      let state: Intent['state'] = pending || incompleteFills ? 'UNKNOWN' : last.status;
      if (terminal.has(state) && orders.some(o => !terminal.has(o.status))) state = 'UNKNOWN';
      if (!pending && orders.every(o => terminal.has(o.status)) && orders.reduce((sum, o) => sum + o.filled, 0) === i.order.quantity) state = 'FILLED';
      const next: Intent = { ...i, orders, state, reconciliations: 0 };
      // Broker terminal status and execution details can arrive separately. Require a stable read before releasing reserves.
      if (i.config.mode === 'LIVE' && terminal.has(state)) {
        const signature = await digest(JSON.stringify(orders));
        const stable = i.terminalSignature === signature && i.terminalObservedAt !== undefined && this.clock() - i.terminalObservedAt >= 15000;
        if (i.terminalSignature !== signature) { next.terminalSignature = signature; next.terminalObservedAt = this.clock(); }
        if (!stable) state = next.state = 'UNKNOWN';
      }
      if (i.pendingCorrelation === order.correlation) { delete next.pendingCorrelation; delete next.nextCredit; }
      await tx.put(`intent:${id}`, next);
      // Persist the notice with the evidence. Repeated reconciliation never repeats an unchanged fill.
      if (order.filled > 0 && (!previous || order.filled !== previous.filled || order.fillPrice !== previous.fillPrice))
        await fillNotice(tx, next, order.id, this.clock());
      if ((order.status === 'REJECTED' || order.rejectionReason !== undefined) &&
        (previous?.status !== order.status || previous?.rejectionReason !== order.rejectionReason))
        await rejectionNotice(tx, next, order.id, this.clock(), order.rejectionReason);
      if (!terminal.has(state)) {
        await schedule(tx, task('reconcile', this.clock() + 15000, id));
        if (!terminal.has(last.status) || pending) await schedule(tx, task('cancel', Math.max(this.clock() + 15000, i.deadline), id));
        if (!pending && !i.repricingBlocked && i.config.strategySettings.pricing.kind === 'LADDER' && this.clock() < i.entryDeadline &&
          orders.at(-1)!.credit! > i.config.strategySettings.pricing.floors[i.alert.symbol])
          await schedule(tx, task('reprice', this.clock() + i.config.strategySettings.pricing.intervalSeconds * 1000, id));
      }
      if (i.config.mode === 'LIVE' && orders.some(o => o.filled > 0) && terminal.has(state) && !i.closedAt)
        await schedule(tx, task('position', Math.max(this.clock() + 3600000, Date.parse(i.alert.expiresAt) + 3600000), id));
    });
  }
  private async reconcilePosition(id: string) {
    const i = await this.intent(id); if (i.closedAt) return;
    const broker = this.brokerFor(i.config); requireThat(broker.positionAbsent, 'POSITION_RECONCILIATION_UNAVAILABLE');
    requireThat(this.clock() > Date.parse(i.alert.expiresAt), 'POSITION_NOT_EXPIRED');
    for (const order of i.orders) {
      const fresh = await broker.get(order.id);
      requireThat(terminal.has(fresh.status) && fresh.filled === order.filled, 'POSITION_ORDER_UNRESOLVED');
    }
    const absent = await broker.positionAbsent(i.order);
    await this.store.atomic(async tx => {
      const current = await tx.get<Intent>(`intent:${id}`); requireThat(current, 'INTENT_NOT_FOUND');
      const first = await tx.get<number>(`position-absent:${id}`);
      if (absent && first && this.clock() - first >= 300000) {
        await tx.put(`intent:${id}`, { ...current, closedAt: this.clock(), reason: 'BROKER_POSITIONS_CONFIRMED_ABSENT' });
        await tx.delete(`position-absent:${id}`);
      } else {
        if (absent) await tx.put(`position-absent:${id}`, first ?? this.clock()); else await tx.delete(`position-absent:${id}`);
        await tx.put(`task:position:${id}`, task('position', this.clock() + (absent ? 300000 : 3600000), id));
      }
    });
  }
  private async reconcile(id: string): Promise<void> {
    const i = await this.intent(id);
    if (i.state === 'CLAIMED' || terminal.has(i.state)) return;
    if (!i.orders.length || i.pendingCorrelation) {
      let found: BrokerOrder[];
      try { found = await this.brokerFor(i.config).find(i.pendingCorrelation ?? i.order.correlation, i.created); }
      catch (e) { if (e instanceof BrokerOrderRejected) { await this.recordRejectedRequest(id, e); return; } throw e; }
      if (found.length !== 1) {
        await this.store.atomic(async tx => {
          const current = await tx.get<Intent>(`intent:${id}`); requireThat(current, 'INTENT_NOT_FOUND');
          const next = { ...current, state: 'UNKNOWN', reconciliations: current.reconciliations + 1,
            reason: found.length > 1 ? 'MULTIPLE_CORRELATION_MATCHES' : 'ORDER_NOT_YET_VISIBLE_REVIEW_REQUIRED' };
          await tx.put(`intent:${id}`, next);
          if (next.reconciliations < 5) await schedule(tx, task('reconcile', this.clock() + 30000, id));
        }); return;
      }
      // Refresh old legs before attaching a replacement; late fills must count against the same budget.
      for (const old of i.orders) await this.record(id, await this.brokerFor(i.config).get(old.id));
      await this.record(id, found[0]!);
    } else {
      for (const o of i.orders) await this.record(id, await this.brokerFor(i.config).get(o.id));
    }
  }
  private async cancel(id: string): Promise<void> {
    try { await this.reconcile(id); }
    catch (e) { await this.store.atomic(tx => tx.put('diagnostic', { at: this.clock(), code: safeError(e) })); }
    const i = await this.intent(id);
    if (terminal.has(i.state)) return;
    const working = i.orders.filter(o => ['PENDING', 'WORKING', 'PARTIALLY_FILLED', 'UNKNOWN'].includes(o.status));
    // A pause does not cancel by itself, but explicit/deadline cancellations remain authorized.
    await this.store.atomic(async tx => {
      const current = await tx.get<Intent>(`intent:${id}`); requireThat(current, 'INTENT_NOT_FOUND');
      await tx.put(`intent:${id}`, { ...current, state: 'UNKNOWN', reason: 'CANCEL_REQUESTED', lastMutationAt: this.clock() });
      await schedule(tx, task('reconcile', this.clock() + 15000, id));
    });
    for (const o of working) await this.brokerFor(i.config).cancel(o.id);
    if (i.config.mode === 'LIVE' && (i.pendingCorrelation || !i.orders.length))
      await this.brokerFor(i.config).cancelUncertain?.(i.pendingCorrelation ?? i.order.correlation);
    await this.reconcile(id);
  }
  async cancelOwned(id: string): Promise<void> {
    await this.intent(id); await this.store.atomic(tx => schedule(tx, task('cancel', this.clock(), id)));
  }
  private async reprice(id: string): Promise<void> {
    await this.reconcile(id);
    let i = await this.intent(id);
    if (terminal.has(i.state) || i.pendingCorrelation || i.state === 'UNKNOWN' || i.repricingBlocked) return;
    if (i.config.mode === 'LIVE' && (i.state !== 'WORKING' || i.orders.some(o => o.filled > 0))) return;
    if (this.clock() >= i.deadline) { await this.cancel(id); return; }
    if ((await this.config()).paused || this.clock() >= i.entryDeadline) return;
    const p = i.config.strategySettings.pricing;
    if (p.kind !== 'LADDER') return;
    const latest = i.orders.at(-1);
    if (!latest || latest.credit === null || !['WORKING', 'PARTIALLY_FILLED'].includes(latest.status)) return;
    const credit = Math.max(p.floors[i.alert.symbol], Math.round((latest.credit - p.decrement) * 100) / 100);
    if (credit === latest.credit) return;
    requireThat(Math.abs(credit / i.tick - Math.round(credit / i.tick)) < 1e-7, 'INVALID_LADDER_TICK');
    await this.authorize(i);
    const current = await this.brokerFor(i.config).get(latest.id);
    await this.record(id, current);
    if (!['WORKING', 'PARTIALLY_FILLED'].includes(current.status)) return;
    i = await this.intent(id);
    const remaining = i.order.quantity - i.orders.reduce((n, o) => n + o.filled, 0);
    if (remaining <= 0) return;
    const correlation = crypto.randomUUID();
    const evidence = await this.brokerFor(i.config).preflight(i.alert, i.config, this.clock());
    const built = strategyRegistry[i.config.strategy].construct(i.alert, remaining, i.config, evidence, this.clock(), correlation);
    requireThat(built.order.legs.every((l, n) => l.symbol === i.order.legs[n]?.symbol), 'REPLACEMENT_CONTRACT_CHANGED');
    const replacement = { ...built.order, credit };
    const preview = await this.brokerFor(i.config).preview(replacement);
    requireThat(Number.isFinite(preview.buyingPower) && preview.buyingPower >= 0 && Number.isFinite(preview.fees) && preview.fees >= 0 &&
      preview.buyingPower + preview.fees <= i.reservation && preview.fees <= i.fees &&
      evidence.buyingPower >= i.reservation, 'REPLACEMENT_PREFLIGHT_CHANGED');
    const replacementHash = await digest(JSON.stringify(replacement));
    await this.store.atomic(async tx => {
      const saved = await tx.get<Intent>(`intent:${id}`); const config = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(saved && !saved.pendingCorrelation && !config.paused && this.clock() < saved.entryDeadline, 'REPLACE_STATE_CHANGED');
      requireThat(saved.lastMutationAt === undefined || this.clock() - saved.lastMutationAt >= p.intervalSeconds * 1000, 'REPRICE_TOO_SOON');
      await tx.put(`intent:${id}`, { ...saved, state: 'UNKNOWN', pendingCorrelation: correlation, nextCredit: credit,
        lastMutationAt: this.clock(), reason: 'REPLACEMENT_PENDING' });
      await tx.put(key('mutation', id, correlation), { parentId: current.id, remaining, credit, correlation,
        order: replacement, hash: replacementHash, created: this.clock() });
      await schedule(tx, task('reconcile', this.clock() + 15000, id));
    });
    try {
      const next = await this.brokerFor(i.config).replace(current.id, remaining, credit, correlation);
      await this.record(id, await this.brokerFor(i.config).get(current.id)); await this.record(id, next);
    } catch (e) {
      if (e instanceof BrokerOrderRejected) await this.recordRejectedRequest(id, e);
      // Other failures preserve UNKNOWN + lineage; no blind retry.
    }
  }
  async intent(id: string): Promise<Intent> {
    const i = await this.store.atomic(tx => tx.get<Intent>(`intent:${id}`)); requireThat(i, 'INTENT_NOT_FOUND'); return i;
  }
  async runDue(limit = 10): Promise<number> {
    if (this.running) return 0;
    this.running = true; let ran = 0;
    try {
      for (; ran < limit; ran++) {
        const now = this.clock(); const lease = now + 120000;
        const work = await this.store.atomic(async tx => {
          const tasks = [...(await tx.list<Task>({ prefix: 'task:' })).values()].filter(t => t.at <= now).sort((a, b) => a.at - b.at);
          const t = tasks[0]; if (!t) return undefined;
          await tx.put(`task:${t.id}`, { ...t, at: lease }); return t;
        });
        if (!work) break;
        try {
          if (work.kind === 'signal') await this.signal(now);
          else if (work.kind === 'submit') await this.submit(work.intentId!);
          else if (work.kind === 'reconcile') await this.reconcile(work.intentId!);
          else if (work.kind === 'cancel') await this.cancel(work.intentId!);
          else if (work.kind === 'position') await this.reconcilePosition(work.intentId!);
          else await this.reprice(work.intentId!);
          await this.store.atomic(async tx => { const current = await tx.get<Task>(`task:${work.id}`);
            if (current?.at === lease) await tx.delete(`task:${work.id}`);
            await tx.delete(`dead:${work.id}`); });
        } catch (e) {
          const reason = safeError(e);
          const retryAt = e instanceof Blocked ? e.retryAt : undefined;
          const transient = retryAt !== undefined || ['PAIR_UNRESOLVED', 'FEED_UNAVAILABLE', 'FEED_HTTP_503', 'CONFIG_CHANGED_DURING_PLAN'].includes(reason);
          await this.store.atomic(async tx => {
            await tx.put('diagnostic', { at: now, code: reason });
            const attempts = work.attempts + (retryAt ? 0 : 1);
            if ((transient || work.kind === 'reconcile' || work.kind === 'cancel' || work.kind === 'position') && attempts < 5 && now - work.created < 3600000) {
              await tx.put(`task:${work.id}`, { ...work, attempts, at: Math.max(now + 30000, retryAt ?? 0) });
            } else {
              await tx.delete(`task:${work.id}`); await tx.put(`dead:${work.id}`, { ...work, reason, at: now });
              if (work.kind === 'signal') await this.finishReceipts(tx, now, 'DEAD', reason);
              if (work.intentId) { const i = await tx.get<Intent>(`intent:${work.intentId}`);
                if (i) await tx.put(`intent:${i.id}`, { ...i, state: i.state === 'CLAIMED' ? 'BLOCKED' : i.state, reason }); }
            }
          });
        }
      }
    } finally { this.running = false; }
    return ran;
  }
  async snapshot() {
    return this.store.atomic(async tx => ({ config: await tx.get<Config>('config') ?? defaultConfig,
      intents: [...(await tx.list<Intent>({ prefix: 'intent:' })).values()],
      tasks: [...(await tx.list<Task>({ prefix: 'task:' })).values()],
      receipts: [...(await tx.list<Receipt>({ prefix: 'receipt:' })).values()],
      latest: await tx.get<Snapshot>('latest') ?? null, baseline: await tx.get('baseline') ?? null,
      webhookTest: await tx.get('webhookTest') ?? null, diagnostic: await tx.get('diagnostic') ?? null,
      notices: await noticeFeed(tx),
      alertHistory: await historySummary(tx),
      deadLetters: [...(await tx.list({ prefix: 'dead:' })).values()] }));
  }
}
