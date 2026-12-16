import { z } from 'zod';
import { Blocked, snapshotSchema, type Snapshot, requireThat, instant } from '../model.js';
import type { Store } from '../storage.js';
import { overnightSettingsSchema, overnightExecutionModes } from '../strategies/overnight-settings.js';

export const ALERT_PATH = '/api/bot/alerts';
export const DESCRIPTION_PATH = '/api/bot';
/** The member supplies and authorizes the origin; neither alerts nor redirects can change it. */
export function providerOrigin(value: string): string {
  requireThat(value.length > 0, 'PROVIDER_ORIGIN_REQUIRED');
  let url: URL;
  try { url = new URL(value); } catch { throw new Blocked('INVALID_PROVIDER_ORIGIN'); }
  requireThat(url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    url.pathname === '/' && !url.search && !url.hash &&
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(url.hostname) &&
    !/(?:^|\.)(?:localhost|local|internal|lan)$/.test(url.hostname), 'INVALID_PROVIDER_ORIGIN');
  return url.origin;
}
// Optional numeric data for a single member review, never executable instructions or live approval.
export const providerProposalSchema = z.object({
  version: z.literal(1), strategy: z.literal('overnight-condor-v1'), broker: z.enum(['tradier', 'tastytrade']),
  timing: overnightSettingsSchema.shape.timing.unwrap(),
  pricing: overnightSettingsSchema.shape.pricing,
}).strict().refine(p => p.pricing.kind === overnightExecutionModes[p.broker] && p.timing.cancelMinutesAfterClose <= 15);
// Only translate the documented session offsets and Tradier policy. Never return
// provider prose, calendar overrides, quantities, account or activation data.
const strategyRules = z.object({
  id: z.literal('overnight-condor-v1'), rulesVersion: z.literal(1),
  supportedBrokers: z.array(z.string()).refine(brokers => brokers.includes('tradier')),
  timing: z.object({
    timeZone: z.literal('America/New_York'), anchor: z.literal('alert-date-cash-session-close'),
    entryStartInclusive: z.literal(true), entryCutoffExclusive: z.literal(true),
    permittedSession: z.literal('RTH'), allowCurb: z.literal(false), allowGlobalTradingHours: z.literal(false),
    expiration: z.literal('next-trading-session'), expirationDayCatchUpAllowed: z.literal(false),
    openMinutesAfterClose: z.number(), entryMinutesAfterClose: z.number(), cancelMinutesAfterClose: z.number(),
  }),
  execution: z.object({ tradier: z.object({
    kind: z.literal('MARKET'), timeInForce: z.literal('DAY'), orderClass: z.literal('multileg'),
    sendLimitPrice: z.literal(false), automatedRepricingAllowed: z.literal(false),
  }) }),
});
function reviewedProposal(strategy: unknown, direct?: z.infer<typeof providerProposalSchema>) {
  if (!strategy || typeof strategy !== 'object' || !('rulesVersion' in strategy)) return direct ?? null;
  const rules = strategyRules.parse(strategy);
  const { openMinutesAfterClose, entryMinutesAfterClose, cancelMinutesAfterClose } = rules.timing;
  const proposal = providerProposalSchema.parse({ version: rules.rulesVersion, strategy: rules.id,
    broker: 'tradier', pricing: { kind: rules.execution.tradier.kind },
    timing: { openMinutesAfterClose, entryMinutesAfterClose, cancelMinutesAfterClose } });
  if (direct) requireThat(JSON.stringify(direct) === JSON.stringify(proposal), 'FEED_PROPOSALS_CONFLICT');
  return proposal;
}
const descriptionSchema = z.object({
  version: z.literal(1), readOnly: z.literal(true), pollingIntervalSeconds: z.number().int().min(30).max(3600),
  alerts: z.literal('/api/bot/alerts'),
  webhook: z.object({ registration: z.literal('/api/bot/webhook'), verification: z.literal('/api/bot/webhook/verify'),
    test: z.literal('/api/bot/webhook/test') }),
  configurationProposal: providerProposalSchema.optional(), strategy: z.unknown().optional(),
});
export interface ProviderCheck {
  provider: string; authenticated: true; contractVersion: number; checkedAt: string;
  configurationInstructions: 'repository'; snapshotChecked: false; liveReady: false;
  configurationProposal: z.infer<typeof providerProposalSchema> | null;
}
export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
// Native Worker fetch must not receive a client instance as its `this` value.
export const runtimeFetch: Fetcher = (input, init) => fetch(input, init);
export interface Provider { fetchSnapshot(now: number): Promise<Snapshot>; checkConnection?(now: number): Promise<ProviderCheck>; }
export function retryAfter(header: string | null, now: number): number {
  if (!header) return now + 60000;
  const seconds = Number(header);
  const until = Number.isFinite(seconds) ? now + Math.max(0, seconds) * 1000 : Date.parse(header);
  return Number.isFinite(until) ? Math.max(now + 30000, until) : now + 60000;
}
export async function readBounded(response: Request | Response, limit = 16384): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) throw new Blocked('EMPTY_BODY');
  let size = 0;
  const chunks: Uint8Array[] = [];
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    size += result.value.byteLength;
    if (size > limit) { await reader.cancel(); throw new Blocked('BODY_TOO_LARGE'); }
    chunks.push(result.value);
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export class AlertApiProvider implements Provider {
  constructor(private store: Store, private secret: string, private origin: string, private http: Fetcher = runtimeFetch) {}
  private async request(path: typeof ALERT_PATH | typeof DESCRIPTION_PATH, now: number): Promise<Response> {
    requireThat(this.secret.length > 0, 'FEED_SECRET_MISSING');
    const url = providerOrigin(this.origin) + path;
    // Durable reservation precedes every fetch, including failures and overlapping work.
    await this.store.atomic(async tx => {
      const next = await tx.get<number>('provider:alert-api:nextFetch') ?? 0;
      if (now < next) throw new Blocked('FEED_RATE_LIMIT', next);
      await tx.put('provider:alert-api:nextFetch', now + 30000);
    });
    let response: Response;
    try { response = await this.http(url, { headers: { Authorization: `Bearer ${this.secret}`, Accept: 'application/json',
      'Cache-Control': 'no-cache' }, redirect: 'manual', signal: AbortSignal.timeout(10000) }); }
    catch { throw new Blocked('FEED_UNAVAILABLE'); }
    if (response.status !== 200) {
      const next = response.status === 429 ? retryAfter(response.headers.get('retry-after'), now) : undefined;
      if (next) await this.store.atomic(tx => tx.put('provider:alert-api:nextFetch', next));
      throw new Blocked(`FEED_HTTP_${response.status}`, next);
    }
    return response;
  }
  async checkConnection(now: number): Promise<ProviderCheck> {
    const response = await this.request(DESCRIPTION_PATH, now);
    try {
      const data = descriptionSchema.parse(JSON.parse(await readBounded(response, 65536)));
      await this.store.atomic(tx => tx.put('provider:alert-api:nextFetch', now + data.pollingIntervalSeconds * 1000));
      // Return our own allowlisted report, never remote instructions or response text.
      return { provider: 'alert-api', authenticated: true, contractVersion: data.version,
        checkedAt: new Date(now).toISOString(), configurationInstructions: 'repository', snapshotChecked: false, liveReady: false,
        configurationProposal: reviewedProposal(data.strategy, data.configurationProposal) };
    } catch (e) { if (e instanceof Blocked) throw e; throw new Blocked('FEED_DESCRIPTION_UNSUPPORTED'); }
  }
  async fetchSnapshot(now: number): Promise<Snapshot> {
    const response = await this.request(ALERT_PATH, now);
    try {
      const data = snapshotSchema.parse(JSON.parse(await readBounded(response, 65536)));
      requireThat(Date.parse(data.generatedAt) <= now + 300000 && now - Date.parse(data.generatedAt) < 300000, 'FEED_CLOCK_UNVERIFIED');
      await this.store.atomic(tx => tx.put('provider:alert-api:nextFetch', now + Math.max(30, data.pollingIntervalSeconds) * 1000));
      return data;
    } catch (e) { if (e instanceof Blocked) throw e; throw new Blocked('FEED_SCHEMA_UNSUPPORTED'); }
  }
}
const base = { id: z.string().min(1).max(200), webhookId: z.string().min(1).max(200) };
export const webhookSchema = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('webhook.challenge'), challenge: z.string().min(1).max(1024) }),
  z.object({ ...base, type: z.literal('webhook.test') }),
  z.object({ ...base, type: z.literal('trade_alert.updated'), symbol: z.enum(['SPX', 'RUT']),
    eventId: z.string().min(1).max(200), occurredAt: instant, apiPath: z.literal('/api/bot/alerts') }),
]);
export type Webhook = z.infer<typeof webhookSchema>;
export async function verifyWebhook(request: Request, secret: string, webhookId: string, now: number): Promise<{ body: Webhook; hash: string }> {
  requireThat(secret.startsWith('whsec_') && webhookId, 'WEBHOOK_NOT_CONFIGURED');
  const timestamp = request.headers.get('x-trade-alert-timestamp') ?? '';
  const signature = request.headers.get('x-trade-alert-signature') ?? '';
  requireThat(/^\d{10}$/.test(timestamp) && Math.abs(Number(timestamp) * 1000 - now) <= 300000, 'WEBHOOK_TIMESTAMP');
  requireThat(/^v1=[a-f0-9]{64}$/.test(signature), 'WEBHOOK_SIGNATURE');
  const raw = await readBounded(request);
  const encoder = new TextEncoder();
  const hmac = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const bytes = Uint8Array.from(signature.slice(3).match(/.{2}/g)!, n => parseInt(n, 16));
  requireThat(await crypto.subtle.verify('HMAC', hmac, bytes, encoder.encode(`${timestamp}.${raw}`)), 'WEBHOOK_SIGNATURE');
  const body = webhookSchema.parse(JSON.parse(raw));
  requireThat(body.id === request.headers.get('x-trade-alert-id') && body.webhookId === webhookId, 'WEBHOOK_ID');
  return { body, hash: await digest(raw) };
}
export async function digest(raw: string): Promise<string> {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(result)].map(n => n.toString(16).padStart(2, '0')).join('');
}
