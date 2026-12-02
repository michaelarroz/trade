import { type Alert, type BrokerOrder, type Calendar, type Config, type OrderArgs, type Snapshot,
  configSchema, defaultConfig, indices, requireThat, Blocked, safeError } from './model.js';
import { type Store, type Task, type Tx, key, schedule } from './storage.js';
import { type Provider, type Webhook, digest } from './providers/infolytics.js';
import type { Broker } from './brokers/types.js';
import { strategyRegistry } from './strategies/registry.js';

export interface Intent {
  id: string; state: 'CLAIMED' | 'SUBMITTING' | 'UNKNOWN' | 'BLOCKED' | BrokerOrder['status'];
  alert: Alert; config: Config; order: OrderArgs; hash: string; created: number;
  deadline: number; entryDeadline: number; reservation: number; loss: number; fees: number; tick: number;
  orders: BrokerOrder[]; pendingCorrelation?: string; nextCredit?: number; reason?: string;
  lastMutationAt?: number; reconciliations: number;
}
export interface Receipt { body: Webhook; hash: string; received: number; status: 'PENDING' | 'DONE' | 'DEAD'; reason?: string; }
const namespace = strategyRegistry['infolytics-overnight-v1'].namespace;
const terminal = new Set(['FILLED', 'CANCELED', 'REJECTED', 'EXPIRED', 'BLOCKED']);
function guard(a: Alert): string { return key('guard', namespace, a.symbol, a.expirationDate); }
function source(a: Alert): string { return key('source', namespace, a.sourceTradeId); }
function task(kind: Task['kind'], at: number, intentId?: string): Task {
  return { id: intentId ? `${kind}:${intentId}` : 'signal', kind, at, created: at, attempts: 0, ...(intentId ? { intentId } : {}) };
}
export class Coordinator {
  private running = false;
  constructor(readonly store: Store, private provider: Provider, private broker: Broker,
    private calendar: Calendar, private clock: () => number = Date.now) {
    requireThat(broker.simulation === true, 'LIVE_EXECUTION_COMPILED_OUT');
  }
  async config(): Promise<Config> { return this.store.atomic(async tx => configSchema.parse(await tx.get('config') ?? defaultConfig)); }
  async checkProvider() {
    requireThat(this.provider.checkConnection, 'PROVIDER_CHECK_UNAVAILABLE');
    return this.provider.checkConnection(this.clock());
  }
  async configure(value: unknown, expectedRevision: number): Promise<Config> {
    const requested = configSchema.parse(value);
    return this.store.atomic(async tx => {
      const current = configSchema.parse(await tx.get('config') ?? defaultConfig);
      requireThat(current.revision === expectedRevision, 'CONFIG_REVISION_CONFLICT');
      if (!requested.paused) requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
      const next = { ...requested, revision: current.revision + 1 };
      await tx.put('config', next); return next;
    });
  }
  async pause(paused: boolean): Promise<Config> {
    return this.store.atomic(async tx => {
      const c = configSchema.parse(await tx.get('config') ?? defaultConfig);
      if (!paused) requireThat(await tx.get('baseline') && await tx.get('webhookTest'), 'BASELINE_AND_SIGNED_TEST_REQUIRED');
      const next = { ...c, paused, revision: c.revision + 1 }; await tx.put('config', next); return next;
    });
  }
  async baseline(): Promise<void> {
    const snapshot = await this.provider.fetchSnapshot(this.clock());
    await this.store.atomic(async tx => {
      for (const r of snapshot.data) if (r.alert) {
        await tx.put(guard(r.alert), 'BASELINE'); await tx.put(source(r.alert), 'BASELINE');
      }
      await tx.put('latest', snapshot); await tx.put('baseline', this.clock());
    });
  }
  async receive(body: Webhook, hash: string): Promise<{ duplicate: boolean }> {
    const now = this.clock();
    return this.store.atomic(async tx => {
      const receiptKey = key('receipt', namespace, body.id);
      const existing = await tx.get<Receipt>(receiptKey);
      if (existing) { requireThat(existing.hash === hash, 'WEBHOOK_ID_REUSED'); return { duplicate: true }; }
      // Bound work and storage during authenticated storms. Retention never deletes trade guards.
      const receipts = await tx.list<Receipt>({ prefix: 'receipt:' });
      for (const [k, r] of receipts) if (r.status !== 'PENDING' && now - r.received > 7 * 86400000) await tx.delete(k);
      requireThat(receipts.size < 10000, 'RECEIPT_CAPACITY_REVIEW_REQUIRED');
      const receipt: Receipt = { body, hash, received: now, status: body.type === 'trade_alert.updated' ? 'PENDING' : 'DONE' };
      if (body.type === 'trade_alert.updated') {
        const age = now - Date.parse(body.occurredAt);
        if (age > 3600000 || age < -300000) { receipt.status = 'DEAD'; receipt.reason = 'STALE_NOTIFICATION'; }
        else await schedule(tx, task('signal', now));
      } else if (body.type === 'webhook.test') await tx.put('webhookTest', now);
      await tx.put(receiptKey, receipt);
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
      }
    });
  }
  private async finishReceipts(tx: Tx, now: number, status: Receipt['status'], reason?: string) {
    for (const [k, r] of await tx.list<Receipt>({ prefix: 'receipt:' }))
      if (r.status === 'PENDING' && r.received <= now) await tx.put(k, { ...r, status, ...(reason ? { reason } : {}) });
  }
  private async signal(started: number): Promise<void> {
    const config = await this.config();
    const snapshot = await this.provider.fetchSnapshot(this.clock());
    await this.store.atomic(tx => tx.put('latest', snapshot));
    const baselined = await this.store.atomic(tx => tx.get('baseline'));
    if (!baselined) {
      await this.store.atomic(async tx => {
        for (const r of snapshot.data) if (r.alert) { await tx.put(guard(r.alert), 'BASELINE'); await tx.put(source(r.alert), 'BASELINE'); }
        await tx.put('baseline', this.clock()); await this.finishReceipts(tx, started, 'DONE', 'BASELINED');
      }); return;
    }
    if (config.paused) {
      await this.store.atomic(tx => this.finishReceipts(tx, started, 'DONE', 'PAUSED')); return;
    }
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
      const evidence = await this.broker.preflight(a, config, this.clock());
      const built = policy.construct(a, plan.quantities[index], config, evidence, this.clock(), crypto.randomUUID());
      const preview = await this.broker.preview(built.order);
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
      // Filled positions keep their reserve until explicit settlement evidence is implemented.
      const reserved = existing.filter(i => !['CANCELED', 'EXPIRED', 'REJECTED', 'BLOCKED'].includes(i.state) || i.orders.some(o => o.filled > 0))
        .reduce((sum, i) => sum + i.reservation, 0);
      const total = prepared.reduce((sum, i) => sum + i.reservation, 0);
      if (prepared.length) {
        requireThat(config.strategySettings.risk && total + reserved + config.strategySettings.risk.buyingPowerReserve <= available, 'COMBINED_BUYING_POWER');
        requireThat(prepared.reduce((sum, i) => sum + i.loss, 0) <= config.strategySettings.risk.maxDefinedLoss &&
          prepared.reduce((sum, i) => sum + i.fees, 0) <= config.strategySettings.risk.maxFees &&
          prepared.reduce((sum, i) => sum + i.order.quantity, 0) <= config.strategySettings.risk.maxContracts, 'COMBINED_RISK_LIMIT');
      }
      await tx.put(planId, { ...plan, config, committedAt: this.clock(), simulation: true });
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
    const data = await this.provider.fetchSnapshot(this.clock());
    await this.store.atomic(tx => tx.put('latest', data));
    const current = data.data.find(r => r.symbol === i.alert.symbol)?.alert;
    requireThat(current && current.action === 'TRADE' && current.sourceTradeId === i.alert.sourceTradeId &&
      current.eventId === i.alert.eventId && JSON.stringify(current.strikes) === JSON.stringify(i.alert.strikes) &&
      current.expirationDate === i.alert.expirationDate, 'SIGNAL_REVISED_OR_DENIED');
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
    const built = strategyRegistry[i.config.strategy].construct(i.alert, i.order.quantity, i.config, await this.broker.preflight(i.alert, i.config, this.clock()), this.clock(), i.order.correlation);
    requireThat(await digest(JSON.stringify(built.order)) === i.hash, 'ORDER_ARGUMENTS_CHANGED');
    const preview = await this.broker.preview(i.order);
    requireThat(Number.isFinite(preview.buyingPower) && preview.buyingPower >= 0 && Number.isFinite(preview.fees) && preview.fees >= 0 &&
      preview.buyingPower + preview.fees <= i.reservation && preview.fees <= i.fees &&
      built.buyingPower >= i.reservation + i.config.strategySettings.risk!.buyingPowerReserve, 'PREFLIGHT_CHANGED');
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
      const order = await this.broker.submit(i.order);
      requireThat(order.id, 'MISSING_ORDER_ID'); await this.record(i.id, order);
    } catch {
      await this.store.atomic(async tx => { const current = await tx.get<Intent>(`intent:${id}`);
        if (current) await tx.put(`intent:${id}`, { ...current, state: 'UNKNOWN', reason: 'SUBMISSION_OUTCOME_UNCERTAIN' }); });
    }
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
      const state = pending || incompleteFills ? 'UNKNOWN' : last.status;
      const next: Intent = { ...i, orders, state, reconciliations: 0 };
      if (i.pendingCorrelation === order.correlation) { delete next.pendingCorrelation; delete next.nextCredit; }
      await tx.put(`intent:${id}`, next);
      if (!terminal.has(state)) {
        await schedule(tx, task('reconcile', this.clock() + 15000, id));
        await schedule(tx, task('cancel', i.deadline, id));
        if (!pending && i.config.strategySettings.pricing.kind === 'LADDER' && this.clock() < i.entryDeadline &&
          orders.at(-1)!.credit! > i.config.strategySettings.pricing.floors[i.alert.symbol])
          await schedule(tx, task('reprice', this.clock() + i.config.strategySettings.pricing.intervalSeconds * 1000, id));
      }
    });
  }
  private async reconcile(id: string): Promise<void> {
    const i = await this.intent(id);
    if (i.state === 'CLAIMED' || terminal.has(i.state)) return;
    if (!i.orders.length || i.pendingCorrelation) {
      const found = await this.broker.find(i.pendingCorrelation ?? i.order.correlation, i.created);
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
      for (const old of i.orders) await this.record(id, await this.broker.get(old.id));
      await this.record(id, found[0]!);
    } else {
      for (const o of i.orders) await this.record(id, await this.broker.get(o.id));
    }
  }
  private async cancel(id: string): Promise<void> {
    await this.reconcile(id);
    const i = await this.intent(id);
    if (terminal.has(i.state)) return;
    const working = i.orders.filter(o => ['WORKING', 'PARTIALLY_FILLED'].includes(o.status));
    if (!working.length || i.pendingCorrelation) {
      await this.store.atomic(tx => schedule(tx, task('reconcile', this.clock() + 30000, id))); return;
    }
    // A pause does not cancel by itself, but explicit/deadline cancellations remain authorized.
    await this.store.atomic(async tx => {
      const current = await tx.get<Intent>(`intent:${id}`); requireThat(current, 'INTENT_NOT_FOUND');
      await tx.put(`intent:${id}`, { ...current, state: 'UNKNOWN', reason: 'CANCEL_REQUESTED', lastMutationAt: this.clock() });
      await schedule(tx, task('reconcile', this.clock() + 15000, id));
    });
    for (const o of working) await this.broker.cancel(o.id);
    await this.reconcile(id);
  }
  async cancelOwned(id: string): Promise<void> {
    await this.intent(id); await this.store.atomic(tx => schedule(tx, task('cancel', this.clock(), id)));
  }
  private async reprice(id: string): Promise<void> {
    await this.reconcile(id);
    let i = await this.intent(id);
    if (terminal.has(i.state) || i.pendingCorrelation || i.state === 'UNKNOWN') return;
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
    const current = await this.broker.get(latest.id);
    await this.record(id, current);
    if (!['WORKING', 'PARTIALLY_FILLED'].includes(current.status)) return;
    i = await this.intent(id);
    const remaining = i.order.quantity - i.orders.reduce((n, o) => n + o.filled, 0);
    if (remaining <= 0) return;
    const correlation = crypto.randomUUID();
    const evidence = await this.broker.preflight(i.alert, i.config, this.clock());
    const built = strategyRegistry[i.config.strategy].construct(i.alert, remaining, i.config, evidence, this.clock(), correlation);
    requireThat(built.order.legs.every((l, n) => l.symbol === i.order.legs[n]?.symbol), 'REPLACEMENT_CONTRACT_CHANGED');
    const replacement = { ...built.order, credit };
    const preview = await this.broker.preview(replacement);
    requireThat(Number.isFinite(preview.buyingPower) && preview.buyingPower >= 0 && Number.isFinite(preview.fees) && preview.fees >= 0 &&
      preview.buyingPower + preview.fees <= i.reservation && preview.fees <= i.fees &&
      evidence.buyingPower >= i.reservation + i.config.strategySettings.risk!.buyingPowerReserve, 'REPLACEMENT_PREFLIGHT_CHANGED');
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
      const next = await this.broker.replace(current.id, remaining, credit, correlation);
      await this.record(id, await this.broker.get(current.id)); await this.record(id, next);
    } catch { /* Persisted UNKNOWN + lineage; no blind retry. */ }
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
          else await this.reprice(work.intentId!);
          await this.store.atomic(async tx => { const current = await tx.get<Task>(`task:${work.id}`);
            if (current?.at === lease) await tx.delete(`task:${work.id}`); });
        } catch (e) {
          const reason = safeError(e);
          const retryAt = e instanceof Blocked ? e.retryAt : undefined;
          const transient = retryAt !== undefined || ['PAIR_UNRESOLVED', 'FEED_UNAVAILABLE', 'FEED_HTTP_503', 'CONFIG_CHANGED_DURING_PLAN'].includes(reason);
          await this.store.atomic(async tx => {
            await tx.put('diagnostic', { at: now, code: reason });
            const attempts = work.attempts + (retryAt ? 0 : 1);
            if ((transient || work.kind === 'reconcile' || work.kind === 'cancel') && attempts < 5 && now - work.created < 3600000) {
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
      deadLetters: [...(await tx.list({ prefix: 'dead:' })).values()] }));
  }
}
