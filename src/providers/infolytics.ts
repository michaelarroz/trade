import { z } from 'zod';
import { Blocked, snapshotSchema, type Snapshot, requireThat, instant } from '../model.js';
import type { Store } from '../storage.js';

export const ALERT_URL = 'https://app.infolytics.io/api/bot/alerts';
export type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
export interface Provider { fetchSnapshot(now: number): Promise<Snapshot>; }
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
export class InfolyticsProvider implements Provider {
  constructor(private store: Store, private secret: string, private http: Fetcher = fetch) {}
  async fetchSnapshot(now: number): Promise<Snapshot> {
    requireThat(this.secret.length > 0, 'FEED_SECRET_MISSING');
    // Durable reservation precedes every fetch, including failures and overlapping work.
    await this.store.atomic(async tx => {
      const next = await tx.get<number>('provider:infolytics:nextFetch') ?? 0;
      if (now < next) throw new Blocked('FEED_RATE_LIMIT', next);
      await tx.put('provider:infolytics:nextFetch', now + 30000);
    });
    let response: Response;
    try { response = await this.http(ALERT_URL, { headers: { Authorization: `Bearer ${this.secret}`, Accept: 'application/json',
      'Cache-Control': 'no-cache' }, redirect: 'error', signal: AbortSignal.timeout(10000) }); }
    catch { throw new Blocked('FEED_UNAVAILABLE'); }
    if (response.status !== 200) {
      const next = response.status === 429 ? retryAfter(response.headers.get('retry-after'), now) : undefined;
      if (next) await this.store.atomic(tx => tx.put('provider:infolytics:nextFetch', next));
      throw new Blocked(`FEED_HTTP_${response.status}`, next);
    }
    try {
      const data = snapshotSchema.parse(JSON.parse(await readBounded(response, 65536)));
      requireThat(Date.parse(data.generatedAt) <= now + 300000 && now - Date.parse(data.generatedAt) < 300000, 'FEED_CLOCK_UNVERIFIED');
      await this.store.atomic(tx => tx.put('provider:infolytics:nextFetch', now + Math.max(30, data.pollingIntervalSeconds) * 1000));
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
