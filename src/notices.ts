import { masked, type Config } from './model.js';
import type { Intent } from './coordinator.js';
import type { Tx } from './storage.js';
import { digest } from './providers/alert-api.js';
import type { RejectionReason } from './brokers/rejections.js';

export interface MemberNotice {
  id: string; sequence: number; observedAt: string;
  kind: 'FILL' | 'INSUFFICIENT_BUYING_POWER' | 'ORDER_REJECTED';
  simulated: boolean; broker: Config['broker']; account: string | null;
  message: string;
  details: Record<string, unknown>;
}
const capacity = 100;
export async function saveNotice(tx: Tx, notice: Omit<MemberNotice, 'sequence'>): Promise<void> {
  if (await tx.get(`notice:${notice.id}`)) return;
  const sequence = (await tx.get<number>('noticeSequence') ?? 0) + 1;
  await tx.put('noticeSequence', sequence);
  await tx.put(`notice:${notice.id}`, { ...notice, sequence });
  const notices = [...(await tx.list<MemberNotice>({ prefix: 'notice:' })).entries()].sort((a, b) => b[1].sequence - a[1].sequence);
  for (const [key] of notices.slice(capacity)) await tx.delete(key);
}
export async function noticeFeed(tx: Tx) {
  const items = [...(await tx.list<MemberNotice>({ prefix: 'notice:' })).values()].sort((a, b) => a.sequence - b.sequence);
  return { items, cursor: await tx.get<number>('noticeSequence') ?? 0, retainedFrom: items[0]?.sequence ?? null,
    delivery: 'ON_READ' as const, automaticDeliveryConfigured: false };
}
export async function fillNotice(tx: Tx, intent: Intent, changedOrderId: string, now: number): Promise<void> {
  const order = intent.orders.find(o => o.id === changedOrderId)!;
  const filled = intent.orders.reduce((n, o) => n + o.filled, 0);
  const allPricesKnown = intent.orders.filter(o => o.filled > 0).every(o => o.fillPrice !== null);
  const average = allPricesKnown ? intent.orders.reduce((n, o) => n + o.filled * (o.fillPrice ?? 0), 0) / filled : null;
  await saveNotice(tx, { id: crypto.randomUUID(), observedAt: new Date(now).toISOString(), kind: 'FILL',
    simulated: intent.config.mode === 'SIMULATION', broker: intent.config.broker, account: masked(intent.config.accountId),
    message: `${intent.config.mode === 'SIMULATION' ? 'Simulated' : 'Broker-reported'} ${filled === intent.order.quantity ? 'complete' : 'partial'} fill: ${filled} of ${intent.order.quantity} ${intent.alert.symbol} four-leg spreads.`,
    details: { intentId: await digest(intent.id), symbol: intent.alert.symbol, expirationDate: intent.alert.expirationDate,
      filledContracts: filled, requestedContracts: intent.order.quantity, quantityUnit: 'FOUR_LEG_SPREADS',
      fillStatus: filled === intent.order.quantity ? 'COMPLETE' : 'PARTIAL', averageNetFillPrice: average,
      priceUnit: 'OPTION_POINTS_PER_SPREAD', positivePriceMeans: 'NET_CREDIT', feesIncluded: false,
      orderType: intent.config.strategySettings.pricing.kind === 'MARKET' ? 'MARKET' : 'LIMIT', submittedLimit: order.credit, orderAverageNetFillPrice: order.fillPrice,
      priceStatus: average === null ? 'NOT_YET_VERIFIED' : 'REPORTED', reconciliationState: intent.state, timeMeaning: 'BOT_OBSERVATION_TIME' } });
}
export async function rejectionNotice(tx: Tx, intent: Intent, orderId: string, now: number, reason: RejectionReason = 'OTHER', replacement = false): Promise<void> {
  const funds = reason === 'INSUFFICIENT_BUYING_POWER';
  await saveNotice(tx, { id: await digest(JSON.stringify(['rejection', intent.id, orderId, reason])), observedAt: new Date(now).toISOString(),
    kind: funds ? 'INSUFFICIENT_BUYING_POWER' : 'ORDER_REJECTED', simulated: intent.config.mode === 'SIMULATION', broker: intent.config.broker, account: masked(intent.config.accountId),
    message: funds ? `The broker rejected the ${replacement ? 'replacement' : 'order'} because buying power was insufficient. Would you like to review your contract quantities?${replacement ? ' The original order may still be working.' : ''}`
      : 'The broker rejected an order. Check its reason with the broker before changing sizing. Any recorded fills still count; the bot will not retry this submission automatically.',
    details: { intentId: await digest(intent.id), symbol: intent.alert.symbol, expirationDate: intent.alert.expirationDate,
      requestedContracts: intent.order.quantity, filledContracts: intent.orders.reduce((n, o) => n + o.filled, 0),
      reason, reasonVerified: funds, replacement, automaticResize: false, automaticRetry: false } });
}
