import { z } from 'zod';
import { type Store, type Tx, key } from '../storage.js';
import { type Alert, type OrderArgs, type BrokerOrder, configSchema, defaultConfig, requireThat, masked, safeError } from '../model.js';
import { TradierConnection, tradierForm } from '../brokers/connections.js';
import { brokerId, normalizeOrder, object, tradierCollection } from '../brokers/normalize.js';
import { calendarFromSessions, tradierSessions } from '../brokers/calendar.js';
import { SessionCalendarVerifier } from '../brokers/session-calendar.js';
import { AlertApiProvider, type Fetcher, digest, runtimeFetch } from '../providers/alert-api.js';
import { archiveSnapshot, historySummary } from '../alert-history.js';
import { easternDate, pair } from '../strategies/overnight.js';

export interface PaperSecrets { SANDBOX_ACCESS_TOKEN: string; SANDBOX_ACCOUNT: string; PAPER_CONTROL_TOKEN: string;
  TRADE_ALERT_API_KEY: string; TRADE_ALERT_API_ORIGIN: string; PAPER_SPX_QUANTITY: string; PAPER_RUT_QUANTITY: string; }
interface PaperOrder { id: string; alert: Alert; originalAction: 'SKIP' | 'TRADE'; args: OrderArgs; hash: string;
  state: 'PREPARED' | 'DISPATCHED' | 'UNKNOWN' | 'BLOCKED' | BrokerOrder['status']; created: number; deadline: number;
  brokerId?: string; evidence?: BrokerOrder; reason?: string; cancelDispatched?: boolean; checks: number; }
const terminal = new Set(['FILLED', 'CANCELED', 'EXPIRED', 'REJECTED', 'BLOCKED']);
export class PaperRuntime {
  private busy = false;
  private broker: TradierConnection;
  private provider: AlertApiProvider;
  private verifier: SessionCalendarVerifier;
  constructor(readonly store: Store, private env: PaperSecrets, private clock = Date.now, http: Fetcher = runtimeFetch) {
    requireThat(/^VA[A-Z0-9]+$/.test(env.SANDBOX_ACCOUNT), 'SANDBOX_ACCOUNT_REQUIRED');
    // This transport can never reach the production brokerage, even after a refactor.
    const sandboxOnly: Fetcher = (input, init) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      requireThat(url.origin === 'https://sandbox.tradier.com' && url.pathname.startsWith('/v1/'), 'PAPER_TRANSPORT_ONLY');
      return http(input, { ...init, redirect: 'manual' });
    };
    this.broker = new TradierConnection('sandbox', env.SANDBOX_ACCESS_TOKEN, sandboxOnly);
    this.provider = new AlertApiProvider(store, env.TRADE_ALERT_API_KEY, env.TRADE_ALERT_API_ORIGIN, http);
    this.verifier = new SessionCalendarVerifier(store, http);
  }
  private config() {
    return configSchema.parse({ ...defaultConfig, mode: 'SIMULATION', environment: 'sandbox', accountId: this.env.SANDBOX_ACCOUNT,
      strategySettings: { ...defaultConfig.strategySettings, quantities: { SPX: Number(this.env.PAPER_SPX_QUANTITY), RUT: Number(this.env.PAPER_RUT_QUANTITY) }, pricing: { kind: 'MARKET' },
        timing: { openMinutesAfterClose: 0, entryMinutesAfterClose: 15, cancelMinutesAfterClose: 15 } } });
  }
  private path(tail: string) { return `/accounts/${encodeURIComponent(this.env.SANDBOX_ACCOUNT)}/${tail}`; }
  async start() {
    requireThat(Object.values(this.config().strategySettings.quantities).some(q => q > 0), 'PAPER_QUANTITIES_REQUIRED');
    await this.broker.connect(this.env.SANDBOX_ACCOUNT);
    await this.store.atomic(tx => tx.put('paper:enabled', true));
    await this.tick(); return this.status();
  }
  async pause() { await this.store.atomic(tx => tx.put('paper:enabled', false)); return this.status(); }
  async status() {
    return this.store.atomic(async tx => ({ paperTrading: true, brokerEnvironment: 'sandbox', account: masked(this.env.SANDBOX_ACCOUNT),
      enabled: await tx.get('paper:enabled') ?? false, overrideSkip: true, quotesDelayedMinutes: 15,
      settings: { quantities: this.config().strategySettings.quantities, orderType: 'MARKET', entry: 'cash close through 15 minutes afterward, subject to verified session cutoff' },
      lastTick: await tx.get('paper:lastTick') ?? null, diagnostic: await tx.get('paper:diagnostic') ?? null,
      history: await historySummary(tx), orders: [...(await tx.list<PaperOrder>({ prefix: 'paper:order:' })).values()].map(o => ({ ...o,
        args: { ...o.args, accountId: masked(o.args.accountId) }, paperTrading: true })) }));
  }
  private async calendar() {
    const now = this.clock(), date = new Date(now), next = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1));
    const cached = await this.store.atomic(tx => tx.get<{ date: string; calendar: Awaited<ReturnType<SessionCalendarVerifier['verify']>> }>('paper:calendar'));
    if (cached?.date === easternDate(now)) return cached.calendar;
    const sessions = [];
    for (const d of [date, next]) sessions.push(...tradierSessions(await this.broker.request(`/markets/calendar?month=${d.getUTCMonth() + 1}&year=${d.getUTCFullYear()}`)));
    const calendar = await this.verifier.verify(calendarFromSessions(sessions), now);
    await this.store.atomic(tx => tx.put('paper:calendar', { date: easternDate(now), calendar })); return calendar;
  }
  private async prepare() {
    const now = this.clock(), config = this.config(), calendar = await this.calendar();
    const session = calendar.sessions.find(s => s.date === easternDate(now));
    requireThat(session?.entrySessionEndsAt, 'PAPER_NO_TRADING_SESSION');
    const open = Date.parse(session.close), deadline = Math.min(open + 15 * 60000, Date.parse(session.entrySessionEndsAt));
    await this.store.atomic(async tx => {
      if (open < deadline && now < deadline) await tx.put('paper:entryWake', now < open ? open : Math.min(now + 30000, deadline));
      else await tx.delete('paper:entryWake');
    });
    if (now < open || now >= deadline) return;
    const dayKey = key('paper:day', session.date);
    if (await this.store.atomic(tx => tx.get(dayKey))) { await this.store.atomic(tx => tx.delete('paper:entryWake')); return; }
    const source = await this.provider.fetchSnapshot(now);
    await this.store.atomic(async tx => { await archiveSnapshot(tx, source, now); await tx.put('paper:sourceLatest', source); });
    const test = structuredClone(source);
    test.data.forEach(r => { if (r.alert) r.alert.action = 'TRADE'; }); // Explicitly authorized sandbox-only policy.
    const plan = pair(test, config, calendar, now);
    requireThat((await this.broker.accounts()).includes(this.env.SANDBOX_ACCOUNT), 'SANDBOX_ACCOUNT_NOT_AUTHORIZED');
    const prepared: PaperOrder[] = [];
    for (const symbol of ['SPX', 'RUT'] as const) {
      const alert = plan.alerts[symbol], quantity = plan.quantities[symbol]; if (!quantity) continue;
      const chain = tradierCollection((await this.broker.request(`/markets/options/chains?symbol=${symbol}&expiration=${alert.expirationDate}`)).options, 'option');
      const strikes = [alert.strikes.putBuy, alert.strikes.putSell, alert.strikes.callSell, alert.strikes.callBuy];
      const legs: OrderArgs['legs'] = strikes.map((strike, n) => {
        const matches = chain.filter(c => c.root_symbol === `${symbol}W` && c.expiration_date === alert.expirationDate &&
          c.strike === strike && c.option_type === (n < 2 ? 'put' : 'call') && Number(c.contract_size) === 100);
        requireThat(matches.length === 1, 'SANDBOX_EXACT_PM_CONTRACT_UNAVAILABLE');
        return { symbol: z.string().min(1).parse(matches[0]!.symbol), quantity, side: n === 0 || n === 3 ? 'Buy to Open' : 'Sell to Open' };
      });
      const args: OrderArgs = { index: symbol, expiration: alert.expirationDate, quantity, legs, credit: null,
        correlation: crypto.randomUUID(), accountId: this.env.SANDBOX_ACCOUNT, broker: 'tradier', environment: 'sandbox' };
      await this.broker.preview(args);
      const original = source.data.find(r => r.symbol === symbol)!.alert!;
      prepared.push({ id: key(symbol, alert.expirationDate), alert: original, originalAction: original.action, args,
        hash: await digest(JSON.stringify(args)), state: 'PREPARED', created: now, deadline, checks: 0 });
    }
    await this.store.atomic(async tx => {
      if (!await tx.get('paper:enabled') || await tx.get(dayKey)) return;
      requireThat(this.clock() < deadline, 'ENTRY_DEADLINE');
      for (const o of prepared) requireThat(!await tx.get(`paper:order:${o.id}`) && !await tx.get(key('paper:source', o.alert.sourceTradeId)), 'PAPER_ALREADY_CONSUMED');
      await tx.put(dayKey, { at: this.clock(), original: source, overrideSkip: true });
      for (const o of prepared) { await tx.put(`paper:order:${o.id}`, o); await tx.put(key('paper:source', o.alert.sourceTradeId), o.id); }
    });
  }
  private async processOrder(order: PaperOrder) {
    const name = `paper:order:${order.id}`;
    if (order.state === 'PREPARED') {
      const claimed = await this.store.atomic(async tx => {
        const current = await tx.get<PaperOrder>(name);
        if (current?.state !== 'PREPARED') return false;
        if (!await tx.get('paper:enabled') || this.clock() >= current.deadline) { await tx.put(name, { ...current, state: 'BLOCKED', reason: 'PAUSED_OR_ENTRY_DEADLINE' }); return false; }
        requireThat(current.args.environment === 'sandbox' && current.args.accountId === this.env.SANDBOX_ACCOUNT &&
          current.hash === await digest(JSON.stringify(current.args)), 'PAPER_DISPATCH_MISMATCH');
        await tx.put(name, { ...current, state: 'DISPATCHED' }); return true;
      });
      if (!claimed) return;
      const form = tradierForm(order.args); form.delete('preview');
      try {
        const response = await this.broker.request(this.path('orders'), form);
        const id = brokerId.parse(object.parse(response.order).id);
        await this.store.atomic(tx => tx.put(name, { ...order, state: 'PENDING', brokerId: id }));
      } catch (e) { await this.store.atomic(tx => tx.put(name, { ...order, state: 'UNKNOWN', reason: safeError(e) })); }
      return; // Acknowledgement is never reported as a fill.
    }
    if (terminal.has(order.state) || order.checks >= 120) return;
    let updated = { ...order, checks: order.checks + 1 };
    await this.store.atomic(tx => tx.put(name, updated));
    try {
      let raw: unknown;
      if (order.brokerId) raw = (await this.broker.request(this.path(`orders/${encodeURIComponent(order.brokerId)}`))).order;
      else {
        const orders = tradierCollection((await this.broker.request(this.path('orders?includeTags=true'))).orders, 'order');
        const matching = orders.filter(o => o.tag === order.args.correlation);
        requireThat(matching.length === 1, 'PAPER_UNCERTAIN_ORDER_REQUIRES_REVIEW'); raw = matching[0];
      }
      const evidence = normalizeOrder(raw, order.args, 'tradier');
      updated = { ...updated, brokerId: evidence.id, evidence, state: evidence.status };
      await this.store.atomic(tx => tx.put(name, updated));
      if (!terminal.has(evidence.status) && this.clock() >= order.deadline && !order.cancelDispatched) {
        await this.store.atomic(tx => tx.put(name, { ...updated, cancelDispatched: true }));
        await this.broker.request(this.path(`orders/${encodeURIComponent(evidence.id)}`), undefined, 'DELETE');
      }
    } catch (e) { await this.store.atomic(async tx => { const current = await tx.get<PaperOrder>(name); await tx.put(name, { ...current, reason: safeError(e) }); }); }
  }
  async tick() {
    if (this.busy) return; this.busy = true;
    try {
      await this.store.atomic(tx => tx.put('paper:lastTick', this.clock()));
      if (await this.store.atomic(tx => tx.get('paper:enabled'))) {
        try { await this.prepare(); }
        catch (e) { await this.store.atomic(tx => tx.put('paper:diagnostic', { at: this.clock(), code: safeError(e) })); }
      }
      const orders = await this.store.atomic(tx => tx.list<PaperOrder>({ prefix: 'paper:order:' }));
      for (const order of orders.values()) await this.processOrder(order);
      await this.store.atomic(async tx => {
        const pending = [...(await tx.list<PaperOrder>({ prefix: 'paper:order:' })).values()].some(o => !terminal.has(o.state) && o.checks < 120);
        const entryWake = await tx.get('paper:enabled') ? await tx.get<number>('paper:entryWake') : undefined;
        if (pending) await tx.setAlarm?.(this.clock() + 30000);
        else if (entryWake && entryWake > this.clock()) await tx.setAlarm?.(entryWake);
        else await tx.deleteAlarm?.();
      });
    } finally { this.busy = false; }
  }
}
export type PaperTx = Tx;
