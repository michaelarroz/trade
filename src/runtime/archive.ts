import { assertCompatibleLedger } from './compatibility.js';
import { z } from 'zod';
import { type Store, key } from '../storage.js';
import { configSchema, requireThat } from '../model.js';
import { type Intent } from '../coordinator.js';
import { initializeHistory } from '../alert-history.js';

const envelopeSchema = z.object({ format: z.literal('uta-encrypted-state-v1'), iv: z.array(z.number().int().min(0).max(255)).length(12),
  ciphertext: z.array(z.number().int().min(0).max(255)).min(16).max(2 * 1024 * 1024) }).strict();
const archiveSchema = z.object({ version: z.literal(1), createdAt: z.number().int(), entries: z.array(z.tuple([z.string().min(1), z.unknown()])).max(100000) }).strict();
async function encryptionKey(token: string) {
  requireThat(token.length >= 32, 'CONTROL_SECRET_REQUIRED');
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const excluded = new Set(['credentialFingerprint', 'oauthRefresh', 'liveGrant', 'liveProposal', 'liveApproval']);
const privateEntry = (key: string) => excluded.has(key) || key.startsWith('agent:');
export async function backup(store: Store, token: string) {
  const entries = await store.atomic(async tx => {
    const result: [string, unknown][] = []; let startAfter = '', bytes = 0;
    for (;;) {
      const page = await tx.list({ prefix: '', startAfter, limit: 50 });
      for (const entry of page) if (!privateEntry(entry[0])) {
        bytes += new TextEncoder().encode(JSON.stringify(entry)).length + 1;
        requireThat(bytes < 2 * 1024 * 1024 - 128, 'BACKUP_CAPACITY_REQUIRES_OFFLINE_EXPORT');
        result.push(entry);
      }
      if (page.size < 50) return result;
      startAfter = [...page.keys()].at(-1)!;
    }
  });
  const plain = new TextEncoder().encode(JSON.stringify({ version: 1, createdAt: Date.now(), entries }));
  requireThat(plain.length <= 2 * 1024 * 1024 - 16, 'BACKUP_CAPACITY_REQUIRES_OFFLINE_EXPORT');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(token), plain);
  return { format: 'uta-encrypted-state-v1', iv: [...iv], ciphertext: [...new Uint8Array(encrypted)] };
}
export async function restore(store: Store, token: string, envelope: unknown) {
  const sealed = envelopeSchema.parse(envelope);
  let bytes: ArrayBuffer;
  try { bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(sealed.iv) }, await encryptionKey(token), new Uint8Array(sealed.ciphertext)); }
  catch { throw new Error('INVALID_BACKUP_OR_CONTROL_SECRET'); }
  const data = archiveSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  const entries = new Map(data.entries); requireThat(entries.size === data.entries.length && ![...entries.keys()].some(privateEntry), 'BACKUP_KEYS_INVALID');
  assertCompatibleLedger(entries);
  const config = configSchema.parse(entries.get('config'));
  // An authenticated archive must still retain every guard attached to a claimed intent.
  for (const [storageKey, value] of entries) if (storageKey.startsWith('intent:')) {
    const i = value as Intent;
    requireThat(i.id && storageKey === `intent:${i.id}` && i.config?.strategy && i.alert?.symbol && i.alert.expirationDate && i.alert.sourceTradeId, 'BACKUP_INTENT_INVALID');
    const namespace = `alert-api:${i.config.strategy}`;
    requireThat(entries.get(key('guard', namespace, i.alert.symbol, i.alert.expirationDate)) === i.id &&
      entries.get(key('source', namespace, i.alert.sourceTradeId)) === i.id, 'BACKUP_TRADE_GUARD_MISSING');
  }
  await store.atomic(async tx => {
    const existing = await tx.list({ prefix: '' });
    requireThat([...existing.keys()].every(k => ['config', 'storageSchema', 'credentialFingerprint', 'alert-history:initialized'].includes(k)), 'RESTORE_REQUIRES_EMPTY_INSTALLATION');
    const current = existing.get('config');
    if (current) requireThat(!configSchema.parse(current).liveEnabled, 'DEACTIVATE_BEFORE_RESTORE');
    for (const [k, v] of entries) await tx.put(k, v);
    if (!entries.has('alert-history:initialized')) await tx.delete('alert-history:initialized');
    await initializeHistory(tx, Date.now());
    await tx.put('config', { ...config, revision: config.revision + 1, paused: true, liveEnabled: false });
    for (const k of ['baseline', 'webhookTest', 'liveGrant', 'liveProposal', 'liveApproval', 'oauthRefresh']) await tx.delete(k);
  });
  return { restored: true, liveEnabled: false, paused: true, entries: entries.size,
    next: 'Reinstall your own secrets, verify the signed webhook test, baseline current alerts, and reconcile saved orders before preparing live activation. Saved deadline cancellations remain scheduled.' };
}
