import { assertCompatibleLedger } from './compatibility.js';
import { Coordinator } from '../coordinator.js';
import { type Store } from '../storage.js';
import { configSchema, defaultConfig } from '../model.js';
import { digest, AlertApiProvider, type Fetcher, runtimeFetch } from '../providers/alert-api.js';
import { SimulationBroker } from '../brokers/simulation.js';
import { TradierConnection, TastytradeConnection } from '../brokers/connections.js';
import { LiveBroker } from '../brokers/live.js';
import { SessionCalendarVerifier } from '../brokers/session-calendar.js';
import type { AgentSecrets } from '../agent/http.js';
import { initializeHistory } from '../alert-history.js';

export interface RuntimeSecrets extends AgentSecrets {
  CONTROL_TOKEN?: string; TRADE_ALERT_API_KEY?: string; TRADE_ALERT_API_ORIGIN?: string; WEBHOOK_SIGNING_SECRET?: string; WEBHOOK_ID?: string;
  TRADIER_ACCESS_TOKEN?: string; TASTYTRADE_CLIENT_SECRET?: string; TASTYTRADE_REFRESH_TOKEN?: string;
}
async function cipherKey(control: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(control));
  return crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function createEngine(store: Store, secrets: RuntimeSecrets, http: Fetcher = runtimeFetch, clock = Date.now) {
  const fingerprint = await digest(JSON.stringify(secrets));
  await store.atomic(async tx => {
    assertCompatibleLedger(new Map<string, unknown>([
      ['config', await tx.get('config')], ['storageSchema', await tx.get('storageSchema')],
      ...await tx.list({ prefix: 'guard:' }), ...await tx.list({ prefix: 'source:' }), ...await tx.list({ prefix: 'intent:' }),
    ]));
    await initializeHistory(tx, clock());
    const previous = await tx.get<string>('credentialFingerprint');
    if (previous !== fingerprint) {
      const config = configSchema.parse(await tx.get('config') ?? defaultConfig);
      await tx.put('config', { ...config, liveEnabled: false, paused: true });
      for (const name of ['liveGrant', 'liveProposal', 'baseline', 'webhookTest', 'oauthRefresh']) await tx.delete(name);
      await tx.put('credentialFingerprint', fingerprint);
    }
  });
  let refreshToken = secrets.TASTYTRADE_REFRESH_TOKEN ?? '';
  const encrypted = await store.atomic(tx => tx.get<{ iv: number[]; bytes: number[] }>('oauthRefresh'));
  if (encrypted) {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(encrypted.iv) },
      await cipherKey(secrets.CONTROL_TOKEN ?? ''), new Uint8Array(encrypted.bytes));
    refreshToken = new TextDecoder().decode(bytes);
  }
  const tradier = new TradierConnection('production', secrets.TRADIER_ACCESS_TOKEN ?? '', http);
  const tasty = new TastytradeConnection('production', secrets.TASTYTRADE_CLIENT_SECRET ?? '', refreshToken, http, clock, async token => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const bytes = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await cipherKey(secrets.CONTROL_TOKEN ?? ''), new TextEncoder().encode(token));
    await store.atomic(tx => tx.put('oauthRefresh', { iv: [...iv], bytes: [...new Uint8Array(bytes)] }));
  });
  const simulation = new SimulationBroker(store);
  const provider = new AlertApiProvider(store, secrets.TRADE_ALERT_API_KEY ?? '', secrets.TRADE_ALERT_API_ORIGIN ?? '', http);
  const calendarVerifier = new SessionCalendarVerifier(store, http);
  return new Coordinator(store, provider, config =>
    config.mode === 'SIMULATION' ? simulation : new LiveBroker(store, config, config.broker === 'tradier' ? tradier : tasty, clock, calendarVerifier),
  { simulationOnly: true, sessions: [] }, clock);
}
