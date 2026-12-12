import { z } from 'zod';
import { type Alert, type BrokerOrder, type Calendar, type Config, type Contract, type OrderArgs, type Preflight,
  Blocked, configSchema, requireThat, instant } from '../model.js';
import { type Store, key } from '../storage.js';
import { digest } from '../providers/alert-api.js';
import { easternDate } from '../strategies/overnight.js';
import { type Broker } from './types.js';
import { TradierConnection, TastytradeConnection, tradierForm, tastyBody } from './connections.js';
import { brokerId, decimal, items, normalizeOrder, object, records, tradierCollection } from './normalize.js';
import type { SessionCalendarVerifier } from './session-calendar.js';
import { calendarFromSessions, tradierSessions, tastyCalendar } from './calendar.js';
import { BrokerOrderRejected, type RejectionReason } from './rejections.js';

export async function configurationHash(config: Config): Promise<string> {
  const { revision: _revision, paused: _paused, liveEnabled: _enabled, ...policy } = config;
  return digest(JSON.stringify(policy));
}
interface Dispatch { args: OrderArgs; created: number; brokerId?: string; parentId?: string; wireCorrelation: string; rejection?: RejectionReason; }
interface OwnedIntent { state: string; order: OrderArgs; config: Config; pendingCorrelation?: string; entryDeadline: number; }
export class LiveBroker implements Broker {
  readonly simulation = false;
  private readonly account: string;
  private readonly prefix: string;
  constructor(private store: Store, private config: Config,
    private connection: TradierConnection | TastytradeConnection, private clock = Date.now, private calendarVerifier?: SessionCalendarVerifier) {
    requireThat(config.mode === 'LIVE' && config.environment === 'production' && config.accountId, 'LIVE_ACCOUNT_REQUIRED');
    this.account = config.accountId;
    this.prefix = key('live-order', config.broker, config.environment, this.account) + ':';
    requireThat((config.broker === 'tradier') === (connection instanceof TradierConnection), 'BROKER_IDENTITY_MISMATCH');
  }
  private path(tail: string) { return `/accounts/${encodeURIComponent(this.account)}/${tail}`; }
  async connect() { return this.connection.connect(this.account); }
  async positionAbsent(args: OrderArgs): Promise<boolean> {
    await this.connect();
    const r = await this.connection.request(this.path('positions'));
    let positions: Record<string, unknown>[];
    if (this.connection instanceof TradierConnection) {
      requireThat('positions' in r, 'POSITIONS_SCHEMA_UNVERIFIED');
      positions = tradierCollection(r.positions, 'position');
    } else positions = items(r);
    return !positions.some(p => args.legs.some(l => l.symbol === p.symbol) && decimal.parse(p.quantity) !== 0);
  }
  async calendar(now: number): Promise<Calendar> {
    requireThat(this.calendarVerifier, 'CALENDAR_VERIFIER_REQUIRED');
    const date = easternDate(now);
    if (this.connection instanceof TradierConnection) {
      const first = new Date(`${date.slice(0, 7)}-01T12:00:00Z`);
      const next = new Date(first); next.setUTCMonth(first.getUTCMonth() + 1);
      const result = [];
      for (const month of [first, next]) result.push(...tradierSessions(await this.connection.request(
        `/markets/calendar?year=${month.getUTCFullYear()}&month=${month.getUTCMonth() + 1}`)));
      return this.calendarVerifier.verify(calendarFromSessions(result), now);
    }
    const until = new Date(now + 14 * 86400000).toISOString().slice(0, 10);
    return this.calendarVerifier.verify(tastyCalendar(await this.connection.request(`/market-time/sessions?instrument-collection=Equity&from-date=${date}&to-date=${until}`)), now);
  }
  private async dispatches() {
    return this.store.atomic(async tx => [...(await tx.list<Dispatch>({ prefix: this.prefix })).values()]);
  }
  private async saved(id: string): Promise<Dispatch> {
    const found = (await this.dispatches()).filter(d => d.brokerId === id);
    requireThat(found.length === 1, 'BOT_ORDER_NOT_OWNED'); return found[0]!;
  }
  private async remember(args: OrderArgs, parent?: Dispatch): Promise<Dispatch> {
    requireThat(args.accountId === this.account && args.broker === this.config.broker && args.environment === 'production', 'BROKER_IDENTITY_MISMATCH');
    const hash = await configurationHash(this.config);
    const argsHash = await digest(JSON.stringify(args));
    return this.store.atomic(async tx => {
      const current = configSchema.parse(await tx.get('config'));
      requireThat(current.mode === 'LIVE' && current.liveEnabled && !current.paused &&
        await configurationHash(current) === hash && await tx.get('liveGrant') === hash, 'LIVE_ACTIVATION_REQUIRED');
      const intents = [...(await tx.list<OwnedIntent>({ prefix: 'intent:' })).values()];
      const intent = intents.find(i => parent ? i.pendingCorrelation === args.correlation : i.order.correlation === args.correlation);
      requireThat(intent && this.clock() < intent.entryDeadline && await configurationHash(intent.config) === hash, 'DURABLE_INTENT_REQUIRED');
      if (!parent) requireThat(intent.state === 'SUBMITTING' && JSON.stringify(intent.order) === JSON.stringify(args), 'DURABLE_ARGUMENTS_MISMATCH');
      else {
        requireThat(intent.state === 'UNKNOWN' && args.quantity === intent.order.quantity, 'REPLACEMENT_BUDGET_MISMATCH');
        const mutations = [...(await tx.list<{ correlation: string; hash: string; parentId: string }>({ prefix: 'mutation:' })).values()];
        requireThat(mutations.some(m => m.correlation === args.correlation && m.parentId === parent?.brokerId &&
          m.hash === argsHash), 'DURABLE_ARGUMENTS_MISMATCH');
      }
      const storageKey = this.prefix + encodeURIComponent(args.correlation);
      requireThat(!await tx.get(storageKey), 'ORDER_ALREADY_DISPATCHED_NO_RETRY');
      const record: Dispatch = { args, created: this.clock(), wireCorrelation: parent?.wireCorrelation ?? args.correlation,
        ...(parent?.brokerId ? { parentId: parent.brokerId } : {}) };
      await tx.put(storageKey, record); return record;
    });
  }
  private async attach(record: Dispatch, id: string): Promise<void> {
    await this.store.atomic(async tx => {
      const storageKey = this.prefix + encodeURIComponent(record.args.correlation);
      const current = await tx.get<Dispatch>(storageKey); requireThat(current, 'DURABLE_DISPATCH_MISSING');
      requireThat(!current.brokerId || current.brokerId === id, 'MULTIPLE_CORRELATION_MATCHES');
      await tx.put(storageKey, { ...current, brokerId: id });
    });
  }
  private async recordRejection<T>(record: Dispatch, request: () => Promise<T>): Promise<T> {
    try { return await request(); }
    catch (e) {
      if (e instanceof BrokerOrderRejected) await this.store.atomic(async tx => {
        const storageKey = this.prefix + encodeURIComponent(record.args.correlation);
        const current = await tx.get<Dispatch>(storageKey); requireThat(current, 'DURABLE_DISPATCH_MISSING');
        await tx.put(storageKey, { ...current, rejection: e.reason });
      });
      throw e;
    }
  }
  async preview(args: OrderArgs) {
    if (this.connection instanceof TradierConnection) {
      const p = await this.connection.preview(args);
      requireThat(p.marginChange !== null && p.estimatedFees !== null && p.estimatedFees >= 0, 'TRADIER_PREVIEW_INCOMPLETE');
      return { buyingPower: Math.abs(p.marginChange), fees: p.estimatedFees };
    }
    const p = await this.connection.preview(args);
    const bp = object.parse(p.buyingPowerEffect), fees = object.parse(p.fees);
    requireThat(bp['change-in-buying-power-effect'] === 'Debit' && fees['total-fees-effect'] === 'Debit', 'PREVIEW_EFFECT_UNVERIFIED');
    const buyingPower = decimal.parse(bp['change-in-buying-power']), totalFees = decimal.parse(fees['total-fees']);
    requireThat(totalFees >= 0, 'PREVIEW_FEES_UNVERIFIED');
    return { buyingPower: Math.abs(buyingPower), fees: totalFees };
  }
  private async rawOrders(submittedAt = this.clock()): Promise<Record<string, unknown>[]> {
    if (this.connection instanceof TastytradeConnection) return this.connection.history(this.account, submittedAt);
    const result: Record<string, unknown>[] = [];
    for (let page = 1; page <= 100; page++) {
      const r = await this.connection.request(this.path(`orders?limit=100&page=${page}&includeTags=true`));
      requireThat('orders' in r, 'ORDERS_SCHEMA_UNVERIFIED');
      const orders = tradierCollection(r.orders, 'order');
      result.push(...orders); if (orders.length < 100) return result;
    }
    throw new Blocked('HISTORY_INCOMPLETE');
  }
  private async rawOrder(id: string): Promise<Record<string, unknown>> {
    const path = this.path(`orders/${encodeURIComponent(id)}`);
    const r = await this.connection.request(path);
    return object.parse(this.connection instanceof TradierConnection ? r.order : r.data);
  }
  async find(correlation: string, submittedAt: number): Promise<BrokerOrder[]> {
    const record = await this.store.atomic(tx => tx.get<Dispatch>(this.prefix + encodeURIComponent(correlation)));
    requireThat(record, 'DURABLE_DISPATCH_MISSING');
    if (record.rejection) throw new BrokerOrderRejected(record.rejection);
    if (record.brokerId) return [await this.get(record.brokerId)];
    const orders = await this.rawOrders(submittedAt);
    const matches = orders.filter(r => record.parentId ? String(r['replaces-order-id']) === record.parentId :
      (this.connection instanceof TradierConnection ? r.tag : r['external-identifier']) === record.wireCorrelation && !r['replaces-order-id']);
    if (matches.length !== 1) return matches.map(r => normalizeOrder(r, record.args, this.config.broker));
    const id = brokerId.parse(matches[0]!.id); await this.attach(record, id); return [await this.get(id)];
  }
  async get(id: string): Promise<BrokerOrder> {
    const record = await this.saved(id); const raw = await this.rawOrder(id);
    requireThat(brokerId.parse(raw.id) === id, 'BROKER_ORDER_ID_MISMATCH');
    return normalizeOrder(raw, record.args, this.config.broker);
  }
  async submit(args: OrderArgs): Promise<BrokerOrder> {
    const record = await this.remember(args);
    let id: string;
    if (this.connection instanceof TradierConnection) {
      const form = tradierForm(args); form.delete('preview');
      const connection = this.connection;
      id = brokerId.parse(object.parse((await this.recordRejection(record, () => connection.request(this.path('orders'), form))).order).id);
    } else {
      const connection = this.connection;
      const r = await this.recordRejection(record, () => connection.request(this.path('orders'), { ...tastyBody(args), 'automated-source': true }));
      id = brokerId.parse(object.parse(object.parse(r.data).order).id);
    }
    await this.attach(record, id);
    // The broker acknowledgement proves identity, never execution. Polling can recover detail later.
    try { return await this.get(id); }
    catch { return { id, correlation: args.correlation, status: 'PENDING', quantity: args.quantity, filled: 0, fillPrice: null, credit: args.credit }; }
  }
  async cancelUncertain(correlation: string): Promise<boolean> {
    const record = await this.store.atomic(tx => tx.get<Dispatch>(this.prefix + encodeURIComponent(correlation)));
    if (!record?.brokerId) return false;
    await this.cancel(record.brokerId); return true;
  }
  async cancel(id: string): Promise<void> {
    await this.saved(id); // Only durable bot-owned orders may be canceled, even while paused.
    if (this.connection instanceof TradierConnection) await this.connection.request(this.path(`orders/${encodeURIComponent(id)}`), undefined, 'DELETE');
    else await this.connection.request(this.path(`orders/${encodeURIComponent(id)}`), undefined, false, 'DELETE');
  }
  async replace(id: string, remaining: number, credit: number, correlation: string): Promise<BrokerOrder> {
    requireThat(this.connection instanceof TastytradeConnection, 'TRADIER_MARKET_ONLY');
    const parent = await this.saved(id); const current = await this.get(id);
    // Native PUT must preserve the original legs/quantity. Never resubmit the full size after a partial fill.
    requireThat(current.status === 'WORKING' && current.filled === 0 && remaining === parent.args.quantity, 'REPRICE_REQUIRES_UNFILLED_WORKING_ORDER');
    const args = { ...parent.args, credit, correlation };
    const record = await this.remember(args, parent);
    const body = { ...tastyBody({ ...args, correlation: parent.wireCorrelation }), 'automated-source': true };
    const connection = this.connection;
    const r = await this.recordRejection(record, () => connection.request(this.path(`orders/${encodeURIComponent(id)}`), body, false, 'PUT'));
    const newId = brokerId.parse(object.parse(r.data).id);
    requireThat(newId !== id, 'REPLACEMENT_ID_UNVERIFIED');
    await this.attach(record, newId);
    try { return await this.get(newId); }
    catch { return { id: newId, parentId: id, correlation, status: 'PENDING', quantity: args.quantity, filled: 0, fillPrice: null, credit }; }
  }
  async preflight(alert: Alert, config: Config, now: number): Promise<Preflight> {
    await this.connect();
    const calendar = await this.calendar(now);
    const session = calendar.sessions.find(s => s.date === easternDate(now));
    requireThat(session && session.date === alert.alertDate && session.next === alert.expirationDate, 'NOT_CURRENT_PRIOR_DAY_SESSION');
    // This adapter routes Day orders in the regular index-options session only, not Curb/GTH.
    requireThat(session.entrySessionEndsAt, 'REGULAR_SESSION_CUTOFF_UNVERIFIED');
    const until = Date.parse(session.entrySessionEndsAt);
    requireThat(now < until && config.strategySettings.timing && config.strategySettings.timing.cancelMinutesAfterClose <= 15, 'BROKER_REGULAR_SESSION_REQUIRED');
    const strikes = [alert.strikes.putBuy, alert.strikes.putSell, alert.strikes.callSell, alert.strikes.callBuy];
    let contracts: Contract[], buyingPower: number, positions: Record<string, unknown>[];
    if (this.connection instanceof TradierConnection) {
      const r = await this.connection.request(`/markets/options/chains?symbol=${alert.symbol}&expiration=${alert.expirationDate}`);
      const chain = tradierCollection(r.options, 'option');
      contracts = strikes.map((strike, n) => {
        const matches = chain.filter(c => c.root_symbol === `${alert.symbol}W` && c.expiration_date === alert.expirationDate &&
          c.strike === strike && c.option_type === (n < 2 ? 'put' : 'call'));
        requireThat(matches.length === 1, 'EXACT_PM_CONTRACT_UNAVAILABLE'); const c = matches[0]!;
        const stamp = (v: unknown) => { const x = decimal.parse(v); return x < 1e12 ? x * 1000 : x; };
        return { symbol: z.string().parse(c.symbol), index: alert.symbol, root: `${alert.symbol}W`, expiration: alert.expirationDate,
          settlement: 'PM', strike, right: n < 2 ? 'put' : 'call', multiplier: decimal.parse(c.contract_size),
          tick: alert.symbol === 'SPX' ? 0.05 : 0.01, bid: decimal.parse(c.bid), ask: decimal.parse(c.ask),
          quotedAt: Math.min(stamp(c.bid_date), stamp(c.ask_date)), realtime: true, tradableUntil: until };
      });
      const b = object.parse((await this.connection.request(this.path('balances'))).balances);
      requireThat(b.account_number === this.account, 'BALANCE_ACCOUNT_MISMATCH');
      const accountType = z.enum(['margin', 'pdt', 'cash']).parse(b.account_type);
      const funds = object.parse(b[accountType]);
      buyingPower = decimal.parse(accountType === 'cash' ? funds.cash_available : funds.option_buying_power);
      const p = await this.connection.request(this.path('positions'));
      requireThat('positions' in p, 'POSITIONS_SCHEMA_UNVERIFIED');
      positions = tradierCollection(p.positions, 'position');
    } else {
      const r = await this.connection.request(`/option-chains/${alert.symbol}/nested`);
      const chains = items(r).filter(c => c['root-symbol'] === `${alert.symbol}W`);
      const candidates = chains.flatMap(c => z.array(object).parse(c.expirations).filter(e => e['expiration-date'] === alert.expirationDate && e['settlement-type'] === 'PM'));
      requireThat(candidates.length === 1, 'EXACT_PM_CONTRACT_UNAVAILABLE');
      const rows = z.array(object).parse(candidates[0]!.strikes);
      const symbols = strikes.map((strike, n) => {
        const matches = rows.filter(s => decimal.parse(s['strike-price']) === strike);
        requireThat(matches.length === 1, 'EXACT_PM_CONTRACT_UNAVAILABLE'); return z.string().parse(matches[0]![n < 2 ? 'put' : 'call']);
      });
      const quotes = items(await this.connection.request(`/market-data/by-type?equity-option=${encodeURIComponent(symbols.join(','))}`));
      contracts = [];
      for (let n = 0; n < symbols.length; n++) {
        const c = object.parse((await this.connection.request(`/instruments/equity-options/${encodeURIComponent(symbols[n]!)}`)).data);
        const qs = quotes.filter(q => q.symbol === symbols[n]); requireThat(qs.length === 1, 'QUOTES_UNVERIFIED'); const q = qs[0]!;
        requireThat(c.active === true && c['is-closing-only'] === false && !c['halted-at'] && q['is-trading-halted'] === false &&
          c['settlement-type'] === 'PM' && c['root-symbol'] === `${alert.symbol}W` && c['expiration-date'] === alert.expirationDate &&
          c.symbol === symbols[n] && decimal.parse(c['strike-price']) === strikes[n] && c['option-type'] === (n < 2 ? 'P' : 'C'), 'INSTRUMENT_RULES_UNVERIFIED');
        contracts.push({ symbol: symbols[n]!, index: alert.symbol, root: `${alert.symbol}W`, expiration: alert.expirationDate, settlement: 'PM',
          strike: strikes[n]!, right: n < 2 ? 'put' : 'call', multiplier: decimal.parse(c['shares-per-contract']), tick: alert.symbol === 'SPX' ? 0.05 : 0.01,
          bid: decimal.parse(q.bid), ask: decimal.parse(q.ask), quotedAt: Date.parse(instant.parse(q['updated-at'])), realtime: true,
          tradableUntil: Math.min(until, Date.parse(instant.parse(c['stops-trading-at']))) });
      }
      const status = object.parse((await this.connection.request(this.path('trading-status'))).data);
      for (const gate of ['is-closed', 'is-frozen', 'is-closing-only', 'is-risk-reducing-only', 'is-in-margin-call'])
        requireThat(status[gate] === false, 'ACCOUNT_TRADING_RESTRICTED');
      requireThat(status['account-number'] === this.account, 'ACCOUNT_STATUS_MISMATCH');
      const b = object.parse((await this.connection.request(this.path('balances'))).data);
      requireThat(b['account-number'] === this.account, 'BALANCE_ACCOUNT_MISMATCH'); buyingPower = decimal.parse(b['derivative-buying-power']);
      positions = items(await this.connection.request(this.path('positions')));
    }
    const expiry = alert.expirationDate.replaceAll('-', '').slice(2);
    const matchesExposure = (symbol: unknown) => typeof symbol === 'string' && new RegExp(`^${alert.symbol}W?\\s*${expiry}[CP]`).test(symbol);
    const positionExposure = positions.some(p => matchesExposure(p.symbol) && decimal.parse(p.quantity) !== 0);
    const owned = new Set((await this.dispatches()).map(d => d.brokerId));
    const orderExposure = (await this.rawOrders()).some(o => {
      if (owned.has(String(o.id))) return false;
      const state = String(o.status).toLowerCase();
      if (['filled', 'canceled', 'cancelled', 'rejected', 'expired', 'removed'].includes(state)) return false;
      const legs = this.connection instanceof TradierConnection ? records(o.leg ?? (o.legs && object.parse(o.legs).leg) ?? null) : records(o.legs);
      return matchesExposure(o.option_symbol) || legs.some(l => matchesExposure(l.option_symbol ?? l.symbol)) ||
        !legs.length && [o.symbol, o['underlying-symbol']].includes(alert.symbol);
    });
    const probe: OrderArgs = { broker: config.broker, environment: config.environment, accountId: this.account,
      index: alert.symbol, expiration: alert.expirationDate, quantity: 1, correlation: 'preview-only',
      credit: config.strategySettings.pricing.kind === 'LADDER' ? config.strategySettings.pricing.start : null,
      legs: contracts.map((c, n) => ({ symbol: c.symbol, quantity: 1, side: n === 0 || n === 3 ? 'Buy to Open' : 'Sell to Open' })) };
    for (const c of contracts) {
      const parsed = /^(SPXW|RUTW)\s*(\d{6})([CP])(\d{8})$/.exec(c.symbol);
      requireThat(parsed && parsed[1] === c.root && parsed[2] === c.expiration.replaceAll('-', '').slice(2) &&
        parsed[3] === (c.right === 'put' ? 'P' : 'C') && Number(parsed[4]) / 1000 === c.strike, 'LISTED_SYMBOL_METADATA_MISMATCH');
    }
    const preview = await this.preview(probe);
    return { contracts, buyingPower, permissions: true, existingExposure: positionExposure || orderExposure, feesPerCondor: preview.fees };
  }
}
