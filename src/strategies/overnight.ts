import { type Alert, type Calendar, type Config, type Index, type OrderArgs, type Preflight,
  type Snapshot, indices, requireThat, Blocked } from '../model.js';

export function easternDate(now: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function sessionWindow(config: Config, session: Calendar['sessions'][number]) {
  requireThat(config.strategySettings.timing, 'TIMING_UNCONFIGURED');
  const close = Date.parse(session.close);
  requireThat(Number.isFinite(close) && easternDate(close) === session.date, 'INVALID_CALENDAR');
  const cutoff = session.entrySessionEndsAt ? Date.parse(session.entrySessionEndsAt) : Infinity;
  if (config.mode === 'LIVE') requireThat(Number.isFinite(cutoff), 'REGULAR_SESSION_CUTOFF_UNVERIFIED');
  const window = { open: close + config.strategySettings.timing.openMinutesAfterClose * 60000,
    entry: Math.min(close + config.strategySettings.timing.entryMinutesAfterClose * 60000, cutoff),
    cancel: Math.min(close + config.strategySettings.timing.cancelMinutesAfterClose * 60000, cutoff) };
  requireThat(window.open < window.entry, 'NO_PERMITTED_ENTRY_WINDOW');
  return window;
}
export function timing(alert: Alert, config: Config, calendar: Calendar, now: number) {
  const session = calendar.sessions.find(s => s.date === easternDate(now));
  requireThat(session && alert.alertDate === session.date && alert.expirationDate === session.next, 'NOT_CURRENT_PRIOR_DAY_SESSION');
  requireThat(Date.parse(alert.expiresAt) > now && alert.status === 'open', 'ALERT_NOT_OPEN');
  return sessionWindow(config, session);
}
export function pair(snapshot: Snapshot, config: Config, calendar: Calendar, now: number) {
  const spx = snapshot.data.find(r => r.symbol === 'SPX')?.alert;
  const rut = snapshot.data.find(r => r.symbol === 'RUT')?.alert;
  // A latest-state feed can still show the previous session while today's pair
  // is being published. Wait for a fresh matching pair, never use the old one.
  const unresolved = !spx || !rut || spx.alertDate !== rut.alertDate || spx.expirationDate !== rut.expirationDate;
  const session = calendar.sessions.find(s => s.date === easternDate(now));
  const wrongSession = session && [spx, rut].some(a => a && (a.alertDate !== session.date || a.expirationDate !== session.next));
  if (session && (unresolved || wrongSession)) {
    const window = sessionWindow(config, session);
    requireThat(now < window.entry, 'ENTRY_DEADLINE');
    const reason = unresolved ? 'PAIR_UNRESOLVED' : 'NOT_CURRENT_PRIOR_DAY_SESSION';
    throw new Blocked(reason, Math.max(window.open, Math.min(now + 30000, window.entry)));
  }
  requireThat(spx && rut, 'PAIR_UNRESOLVED');
  requireThat(spx.alertDate === rut.alertDate && spx.expirationDate === rut.expirationDate, 'PAIR_UNRESOLVED');
  for (const alert of [spx, rut]) {
    requireThat(config.strategySettings.supportedLevels.includes(alert.level), 'UNSUPPORTED_LEVEL');
    const s = alert.strikes;
    requireThat(s.putBuy < s.putSell && s.putSell < s.callSell && s.callSell < s.callBuy, 'INVALID_STRIKES');
    const window = timing(alert, config, calendar, now);
    requireThat(now < window.entry, 'ENTRY_DEADLINE');
    if (now < window.open) throw new Blocked('BEFORE_WINDOW', window.open);
  }
  const eligible = { SPX: spx.action === 'TRADE' && config.strategySettings.quantities.SPX > 0,
    RUT: rut.action === 'TRADE' && config.strategySettings.quantities.RUT > 0 };
  const split = eligible.SPX && eligible.RUT;
  const quantities = Object.fromEntries(indices.map(i => [i, eligible[i] ? Math.floor(config.strategySettings.quantities[i] / (split ? 2 : 1)) : 0])) as Record<Index, number>;
  return { alerts: { SPX: spx, RUT: rut }, eligible, quantities, configVersion: config.revision };
}
export function initialCredit(config: Config, index: Index): number | null {
  const p = config.strategySettings.pricing;
  requireThat(p.kind !== 'UNSET', 'PRICING_UNCONFIGURED');
  if (p.kind === 'MARKET') { requireThat(config.broker === 'tradier', 'MARKET_UNSUPPORTED'); return null; }
  return Math.max(p.start, p.floors[index]);
}
export function construct(alert: Alert, quantity: number, config: Config, preflight: Preflight, now: number, correlation: string) {
  requireThat(config.accountId, 'ACCOUNT_UNCONFIGURED');
  requireThat(preflight.permissions && !preflight.existingExposure, 'ACCOUNT_EXPOSURE_OR_PERMISSION');
  requireThat(Number.isFinite(preflight.buyingPower) && preflight.buyingPower >= 0 &&
    Number.isFinite(preflight.feesPerCondor) && preflight.feesPerCondor >= 0, 'INVALID_ACCOUNT_EVIDENCE');
  requireThat(Number.isSafeInteger(quantity) && quantity > 0, 'INVALID_QUANTITY');
  const strikes = [alert.strikes.putBuy, alert.strikes.putSell, alert.strikes.callSell, alert.strikes.callBuy];
  const contracts = strikes.map((strike, n) => {
    const found = preflight.contracts.filter(c => c.index === alert.symbol && c.expiration === alert.expirationDate &&
      c.strike === strike && c.right === (n < 2 ? 'put' : 'call') && c.root === `${alert.symbol}W` && c.settlement === 'PM');
    requireThat(found.length === 1, 'EXACT_PM_CONTRACT_UNAVAILABLE');
    const c = found[0]!;
    requireThat(c.multiplier === 100 && c.tick > 0 && Number.isFinite(c.tick) && c.tradableUntil > now, 'INSTRUMENT_RULES_UNVERIFIED');
    requireThat(Number.isFinite(c.bid) && Number.isFinite(c.ask) && c.bid >= 0 && c.ask > 0 && c.bid <= c.ask &&
      c.realtime && Number.isFinite(c.quotedAt) && c.quotedAt > 0 && now >= c.quotedAt, 'QUOTES_UNVERIFIED');
    return c;
  });
  requireThat(new Set(contracts.map(c => c.symbol)).size === 4, 'DUPLICATE_LEG');
  const credit = initialCredit(config, alert.symbol);
  const width = Math.max(strikes[1]! - strikes[0]!, strikes[3]! - strikes[2]!);
  if (credit !== null) requireThat(credit < Math.min(strikes[1]! - strikes[0]!, strikes[3]! - strikes[2]!) &&
    contracts.every(c => Math.abs(credit / c.tick - Math.round(credit / c.tick)) < 1e-7), 'INVALID_CREDIT_OR_TICK');
  // Market orders have no guaranteed credit: reserve the full wing width.
  const fees = preflight.feesPerCondor * quantity;
  const worstCredit = config.strategySettings.pricing.kind === 'LADDER' ? config.strategySettings.pricing.floors[alert.symbol] : (credit ?? 0);
  if (config.strategySettings.pricing.kind === 'LADDER') {
    const p = config.strategySettings.pricing;
    requireThat(contracts.every(c => [p.start, p.decrement, p.floors[alert.symbol]].every(v =>
      Math.abs(v / c.tick - Math.round(v / c.tick)) < 1e-7)), 'INVALID_LADDER_TICK');
  }
  const loss = (width - worstCredit) * 100 * quantity + fees;
  const order: OrderArgs = { index: alert.symbol, expiration: alert.expirationDate, quantity,
    legs: contracts.map((c, n) => ({ symbol: c.symbol, quantity, side: n === 0 || n === 3 ? 'Buy to Open' : 'Sell to Open' })),
    credit, correlation, accountId: config.accountId, broker: config.broker, environment: config.environment };
  return { order, loss, fees, width, tick: Math.max(...contracts.map(c => c.tick)), buyingPower: preflight.buyingPower };
}
