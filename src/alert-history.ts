import { z } from 'zod';
import type { Receipt } from './coordinator.js';
import type { Snapshot } from './model.js';
import { requireThat } from './model.js';
import { digest } from './providers/alert-api.js';
import type { Tx } from './storage.js';

const prefix = 'alert-history:row:';
const rowKey = (sequence: number) => prefix + String(sequence).padStart(16, '0');
const metaKey = 'alert-history:meta';
type Meta = { total: number; notifications: number; snapshots: number };
type HistoryData = { recordedAt: number; retainedOnUpgrade: boolean } & (
  { kind: 'notification'; receipt: Receipt } | { kind: 'snapshot'; snapshot: Snapshot }
);
export type HistoryEntry = HistoryData & { sequence: number };
export const historyQuery = z.object({ after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional() }).strict();
const metadata = async (tx: Tx): Promise<Meta> => await tx.get<Meta>(metaKey) ?? { total: 0, notifications: 0, snapshots: 0 };
async function append(tx: Tx, identity: string, value: HistoryData, kind: 'notifications' | 'snapshots') {
  const meta = await metadata(tx), sequence = meta.total + 1;
  requireThat(Number.isSafeInteger(sequence), 'ALERT_HISTORY_CAPACITY_REVIEW_REQUIRED');
  await tx.put(rowKey(sequence), { ...value, sequence });
  await tx.put(identity, sequence);
  await tx.put(metaKey, { ...meta, total: sequence, [kind]: meta[kind] + 1 });
}
const notificationKey = async (id: string) => 'alert-history:notification:' + await digest(id);
export async function archivedReceipt(tx: Tx, id: string): Promise<Receipt | undefined> {
  const sequence = await tx.get<number>(await notificationKey(id));
  const entry = sequence ? await tx.get<HistoryEntry>(rowKey(sequence)) : undefined;
  return entry?.kind === 'notification' ? entry.receipt : undefined;
}
export async function archiveReceipt(tx: Tx, receipt: Receipt, retainedOnUpgrade = false) {
  if (receipt.body.type !== 'trade_alert.updated') return;
  const identity = await notificationKey(receipt.body.id);
  const sequence = await tx.get<number>(identity);
  if (sequence) {
    const old = await tx.get<HistoryEntry>(rowKey(sequence));
    requireThat(old?.kind === 'notification' && old.receipt.hash === receipt.hash, 'ALERT_HISTORY_CONFLICT');
    // Keep the original notification and its final processing result after hot-cache cleanup.
    await tx.put(rowKey(sequence), { ...old, receipt });
  } else await append(tx, identity, { kind: 'notification', recordedAt: receipt.received, retainedOnUpgrade, receipt }, 'notifications');
}
export async function archiveSnapshot(tx: Tx, snapshot: Snapshot, now: number, retainedOnUpgrade = false) {
  // generatedAt changes on polling. Only distinct complete data versions need another row.
  const identity = 'alert-history:snapshot:' + await digest(JSON.stringify(snapshot.data));
  if (await tx.get(identity)) return;
  await append(tx, identity, { kind: 'snapshot', recordedAt: now, retainedOnUpgrade, snapshot }, 'snapshots');
}
export async function initializeHistory(tx: Tx, now: number) {
  if (await tx.get('alert-history:initialized')) return;
  // One-time, additive upgrade: retain everything still available without replaying it.
  for (const r of (await tx.list<Receipt>({ prefix: 'receipt:' })).values()) await archiveReceipt(tx, r, true);
  const latest = await tx.get<Snapshot>('latest');
  if (latest) await archiveSnapshot(tx, latest, now, true);
  await tx.put('alert-history:initialized', { at: now, version: 1 });
}
export async function historySummary(tx: Tx) {
  return { ...await metadata(tx), retention: 'NO_AUTOMATIC_EXPIRY', initialized: await tx.get('alert-history:initialized') ?? null };
}
export async function historyPage(tx: Tx, input: unknown = {}) {
  const { after = 0, limit = 50 } = historyQuery.parse(input);
  const entries = [...(await tx.list<HistoryEntry>({ prefix, startAfter: rowKey(after), limit: limit + 1 })).values()];
  const items = entries.slice(0, limit);
  return { items, nextCursor: items.at(-1)?.sequence ?? after, hasMore: entries.length > limit,
    ...await historySummary(tx), authoritativeForNewEntry: false };
}
