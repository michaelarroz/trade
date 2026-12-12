import { z } from 'zod';
import { type Config, type OrderArgs, Blocked, requireThat, masked } from '../model.js';
import { type Fetcher, readBounded, retryAfter, runtimeFetch } from '../providers/alert-api.js';
import { BrokerOrderRejected, rejectionReason } from './rejections.js';

const object = z.record(z.string(), z.unknown());
const identifier = z.union([z.string().min(1), z.number()]).transform(String);
export interface ConnectionReport { broker: string; environment: string; account: string | null;
  connected: boolean; liveReady: false; diagnostics: string[]; }
async function json(response: Response, name: string, submittedOrder = false): Promise<Record<string, unknown>> {
  if (submittedOrder && (name === 'TASTYTRADE' && response.status === 422 || name === 'TRADIER' && [200, 400].includes(response.status))) {
    let error: unknown;
    try {
      const body = object.parse(JSON.parse(await readBounded(response.clone(), 65536)));
      if (name === 'TASTYTRADE' && !body.data && body.error && typeof body.error === 'object' &&
        (body.error as Record<string, unknown>).code === 'preflight_check_failure') error = body.error;
      if (name === 'TRADIER' && body.errors && !body.order) error = body.errors;
    } catch { /* Malformed/unverified responses keep the existing uncertain-outcome handling. */ }
    if (error) {
      const reason = rejectionReason(name === 'TRADIER' ? 'tradier' : 'tastytrade', error);
      // Tradier downstream errors without a recognized rejection remain uncertain.
      if (name === 'TASTYTRADE' || reason === 'INSUFFICIENT_BUYING_POWER') throw new BrokerOrderRejected(reason);
    }
  }
  if (!response.ok) throw new Blocked(`${name}_HTTP_${response.status}`,
    response.status === 429 ? retryAfter(response.headers.get('retry-after'), Date.now()) : undefined);
  if (response.status === 204) return {};
  try {
    const data = object.parse(JSON.parse(await readBounded(response, 1024 * 1024)));
    requireThat(!data.errors && !data.error, `${name}_BROKER_ERROR`); return data;
  } catch (e) { if (e instanceof Blocked) throw e; throw new Blocked(`${name}_SCHEMA_UNVERIFIED`); }
}
function validateOrder(args: OrderArgs): void {
  requireThat(args.legs.length === 4 && new Set(args.legs.map(l => l.symbol)).size === 4 &&
    Number.isInteger(args.quantity) && args.quantity > 0 && args.legs.every((l, n) => l.quantity === args.quantity &&
      l.side === (n === 0 || n === 3 ? 'Buy to Open' : 'Sell to Open')), 'INVALID_FOUR_LEG_ORDER');
  requireThat(args.credit === null || Number.isFinite(args.credit) && args.credit > 0, 'INVALID_PRICE');
  requireThat(!args.legs.some(l => l.symbol.startsWith('SIM-')), 'SIMULATION_SYMBOL_NOT_ROUTABLE');
}
export function tradierForm(args: OrderArgs): URLSearchParams {
  validateOrder(args);
  requireThat(args.credit === null, 'TRADIER_MARKET_ONLY');
  const form = new URLSearchParams({ class: 'multileg', symbol: args.index, duration: 'day',
    type: 'market', tag: args.correlation, preview: 'true' });
  args.legs.forEach((l, n) => {
    form.set(`option_symbol[${n}]`, l.symbol); form.set(`quantity[${n}]`, String(l.quantity));
    form.set(`side[${n}]`, l.side === 'Buy to Open' ? 'buy_to_open' : 'sell_to_open');
  });
  return form;
}
export function tastyBody(args: OrderArgs) {
  validateOrder(args); requireThat(args.credit !== null, 'TASTYTRADE_LIMIT_REQUIRED');
  return { 'time-in-force': 'Day', 'order-type': 'Limit', price: args.credit.toFixed(2),
    'price-effect': 'Credit', 'external-identifier': args.correlation,
    legs: args.legs.map(l => ({ 'instrument-type': 'Equity Option', symbol: l.symbol, quantity: l.quantity, action: l.side })) };
}
export class TradierConnection {
  private readonly base: string;
  constructor(private environment: Config['environment'], private token: string, private http: Fetcher = runtimeFetch) {
    this.base = environment === 'production' ? 'https://api.tradier.com/v1' : 'https://sandbox.tradier.com/v1';
  }
  async request(path: string, form?: URLSearchParams, method = form ? 'POST' : 'GET') {
    requireThat(this.token.length > 0, 'TRADIER_SECRET_MISSING');
    let response: Response;
    try { response = await this.http(`${this.base}${path}`, { method,
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      ...(form ? { body: form.toString() } : {}), redirect: 'manual', signal: AbortSignal.timeout(10000) }); }
    catch { throw new Blocked('TRADIER_UNAVAILABLE'); }
    requireThat(response.headers.get('x-ratelimit-available') !== '0', 'TRADIER_QUOTA_EXHAUSTED');
    return json(response, 'TRADIER', method === 'POST' && /\/orders$/.test(path) && form?.get('preview') !== 'true');
  }
  async accounts(): Promise<string[]> {
    const payload = await this.request('/user/profile');
    const profile = z.object({ profile: z.object({ account: z.union([
      z.object({ account_number: identifier }), z.array(z.object({ account_number: identifier })),
    ]) }) }).parse(payload);
    const accounts = profile.profile.account; return (Array.isArray(accounts) ? accounts : [accounts]).map(a => a.account_number);
  }
  async connect(accountId: string): Promise<ConnectionReport> {
    requireThat((await this.accounts()).includes(accountId), 'TRADIER_ACCOUNT_NOT_AUTHORIZED');
    const data = await this.request(`/accounts/${encodeURIComponent(accountId)}/balances`);
    requireThat(data.balances && typeof data.balances === 'object', 'TRADIER_BALANCES_UNVERIFIED');
    return { broker: 'tradier', environment: this.environment, account: masked(accountId), connected: true, liveReady: false,
      diagnostics: ['READ_ONLY_CONNECTION', 'OPTIONS_PERMISSION_AND_PM_CONTRACTS_UNVERIFIED',
        ...(this.environment === 'sandbox' ? ['SANDBOX_QUOTES_DELAYED'] : [])] };
  }
  async preview(args: OrderArgs) {
    requireThat(args.broker === 'tradier' && args.environment === this.environment, 'BROKER_IDENTITY_MISMATCH');
    await this.connect(args.accountId);
    const result = await this.request(`/accounts/${encodeURIComponent(args.accountId)}/orders`, tradierForm(args));
    const order = z.object({ order: z.object({ result: z.boolean(), cost: z.number().optional(), fees: z.number().optional(), commission: z.number().optional(),
      margin_change: z.number().optional() }) }).parse(result).order;
    requireThat(order.result, 'TRADIER_PREVIEW_REJECTED');
    return { validated: true, estimatedCost: order.cost ?? null, estimatedFees: order.fees === undefined || order.commission === undefined ? null : order.fees + order.commission,
      marginChange: order.margin_change ?? null, liveReady: false };
  }
  async workingOrders(accountId: string): Promise<unknown> {
    requireThat((await this.accounts()).includes(accountId), 'TRADIER_ACCOUNT_NOT_AUTHORIZED');
    return (await this.request(`/accounts/${encodeURIComponent(accountId)}/orders`)).orders;
  }
}
export class TastytradeConnection {
  private base: string;
  private access = '';
  private expires = 0;
  private refreshing: Promise<void> | undefined;
  constructor(private environment: Config['environment'], private clientSecret: string,
    private refreshToken: string, private http: Fetcher = runtimeFetch, private clock = Date.now,
    private onRefreshRotation?: (token: string) => Promise<void>) {
    this.base = environment === 'production' ? 'https://api.tastyworks.com' : 'https://api.cert.tastyworks.com';
  }
  private async refresh(): Promise<void> {
    if (!this.refreshing) this.refreshing = (async () => {
      requireThat(this.clientSecret && this.refreshToken, 'TASTYTRADE_SECRETS_MISSING');
      let response: Response;
      try { response = await this.http(`${this.base}/oauth/token`, { method: 'POST',
        headers: { 'User-Agent': 'universal-trade-agent/0.2.0', 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ grant_type: 'refresh_token', client_secret: this.clientSecret, refresh_token: this.refreshToken }),
        redirect: 'manual', signal: AbortSignal.timeout(10000) }); }
      catch { throw new Blocked('TASTYTRADE_REFRESH_UNAVAILABLE'); }
      const data = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().optional(),
        refresh_token: z.string().min(1).optional() }).parse(await json(response, 'TASTYTRADE_REFRESH'));
      if (data.refresh_token && data.refresh_token !== this.refreshToken) {
        requireThat(this.onRefreshRotation, 'REFRESH_ROTATION_REQUIRES_SECURE_STORAGE');
        await this.onRefreshRotation(data.refresh_token); this.refreshToken = data.refresh_token;
      }
      this.access = data.access_token; this.expires = this.clock() + Math.min(data.expires_in ?? 900, 900) * 1000 - 60000;
    })().finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  async request(path: string, body?: unknown, retry = true, method = body ? 'POST' : 'GET'): Promise<Record<string, unknown>> {
    if (this.clock() >= this.expires) await this.refresh();
    const used = this.access;
    let response: Response;
    try { response = await this.http(`${this.base}${path}`, { method,
      headers: { Authorization: `Bearer ${used}`, 'User-Agent': 'universal-trade-agent/0.2.0', Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual', signal: AbortSignal.timeout(10000) }); }
    catch { throw new Blocked('TASTYTRADE_UNAVAILABLE'); }
    if (response.status === 401 && retry && method === 'GET') {
      if (this.access === used) { this.expires = 0; await this.refresh(); }
      return this.request(path, undefined, false);
    }
    return json(response, 'TASTYTRADE', method === 'POST' && /\/orders$/.test(path) || method === 'PUT' && /\/orders\/[^/]+$/.test(path));
  }
  async accounts() {
    const r = await this.request('/customers/me/accounts');
    return z.object({ data: z.object({ items: z.array(z.object({
      account: z.object({ 'account-number': z.string(), 'is-closed': z.boolean() }), 'authority-level': z.string(),
    })) }) }).parse(r).data.items;
  }
  async connect(accountId: string): Promise<ConnectionReport> {
    const selected = (await this.accounts()).find(a => a.account['account-number'] === accountId);
    requireThat(selected && !selected.account['is-closed'], 'TASTYTRADE_ACCOUNT_NOT_AUTHORIZED');
    requireThat(selected['authority-level'] === 'owner', 'TASTYTRADE_PERSONAL_OWNER_REQUIRED');
    const balances = await this.request(`/accounts/${encodeURIComponent(accountId)}/balances`);
    requireThat(balances.data && typeof balances.data === 'object', 'TASTYTRADE_BALANCES_UNVERIFIED');
    return { broker: 'tastytrade', environment: this.environment, account: masked(accountId), connected: true, liveReady: false,
      diagnostics: ['READ_ONLY_CONNECTION', 'OPTIONS_PERMISSION_AND_PM_CONTRACTS_UNVERIFIED'] };
  }
  async preview(args: OrderArgs) {
    requireThat(args.broker === 'tastytrade' && args.environment === this.environment, 'BROKER_IDENTITY_MISMATCH');
    await this.connect(args.accountId);
    const data = object.parse((await this.request(`/accounts/${encodeURIComponent(args.accountId)}/orders/dry-run`, tastyBody(args))).data);
    requireThat((data.errors === undefined || Array.isArray(data.errors) && data.errors.length === 0) &&
      (data.warnings === undefined || Array.isArray(data.warnings) && data.warnings.length === 0), 'TASTYTRADE_PREVIEW_WARNING_OR_ERROR');
    requireThat(data['buying-power-effect'] && data['fee-calculation'], 'TASTYTRADE_PREVIEW_INCOMPLETE');
    return { validated: true, liveReady: false, buyingPowerEffect: data['buying-power-effect'], fees: data['fee-calculation'] };
  }
  async history(accountId: string, submittedAt: number): Promise<Record<string, unknown>[]> {
    await this.connect(accountId);
    const start = new Date(submittedAt - 2 * 86400000).toISOString().slice(0, 10);
    const orders: Record<string, unknown>[] = [];
    for (let page = 0; page < 100; page++) {
      const r = await this.request(`/accounts/${encodeURIComponent(accountId)}/orders?start-date=${start}&page-offset=${page}&per-page=100`);
      const parsed = z.object({ data: z.object({ items: z.array(object) }), pagination: z.object({
        'total-pages': z.number().int().nonnegative(), 'page-offset': z.number().int().nonnegative(),
      }).optional() }).parse(r);
      orders.push(...parsed.data.items);
      if (parsed.pagination) {
        requireThat(parsed.pagination['page-offset'] === page, 'HISTORY_PAGE_MISMATCH');
        if (page + 1 >= parsed.pagination['total-pages']) return orders;
      } else if (parsed.data.items.length < 100) return orders;
    }
    throw new Blocked('HISTORY_INCOMPLETE');
  }
}
