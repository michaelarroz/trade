import { z } from 'zod';
import { requireThat, type BrokerOrder, type OrderArgs, type OrderStatus } from '../model.js';
import { rejectionReason } from './rejections.js';

export const object = z.record(z.string(), z.unknown());
export const decimal = z.union([z.number(), z.string().regex(/^-?\d+(?:\.\d+)?$/)]).transform(Number).refine(Number.isFinite);
export const count = decimal.refine(v => Number.isInteger(v) && v >= 0);
export const brokerId = z.union([z.string().min(1).max(200), z.number().int().positive()]).transform(String);
export function records(value: unknown): Record<string, unknown>[] {
  if (value === null) return [];
  return z.array(object).parse(Array.isArray(value) ? value : [value]);
}
export function tradierCollection(value: unknown, child: string): Record<string, unknown>[] {
  // Tradier returns the literal string "null" for some empty account collections.
  if (value === null || value === 'null') return [];
  const nested = object.parse(value)[child];
  return nested === 'null' ? [] : records(nested);
}
export function items(value: unknown): Record<string, unknown>[] {
  return z.object({ data: z.object({ items: z.array(object) }) }).parse(value).data.items;
}
export function normalizeOrder(raw: unknown, args: OrderArgs, broker: 'tradier' | 'tastytrade'): BrokerOrder {
  const r = object.parse(raw); const tasty = broker === 'tastytrade';
  const id = brokerId.parse(r.id);
  const rawStatus = z.string().parse(r.status).toLowerCase().replace(/[ _-]/g, '');
  const states: Record<string, OrderStatus> = { open: 'WORKING', live: 'WORKING', partiallyfilled: 'PARTIALLY_FILLED',
    filled: 'FILLED', cancelled: 'CANCELED', canceled: 'CANCELED', rejected: 'REJECTED', expired: 'EXPIRED',
    removed: 'CANCELED', partiallyremoved: 'CANCELED', pending: 'PENDING', received: 'PENDING', accepted: 'PENDING',
    routed: 'PENDING', inflight: 'PENDING', contingent: 'PENDING', cancelrequested: 'PENDING', replacerequested: 'PENDING' };
  let status = states[rawStatus] ?? 'UNKNOWN';
  const legs = records(tasty ? r.legs : r.leg ?? (r.legs && object.parse(r.legs).leg));
  requireThat(legs.length === 4, 'ORDER_LEGS_UNVERIFIED');
  const fills: number[] = []; const prices: (number | null)[] = [];
  for (const expected of args.legs) {
    const matched = legs.filter(l => (tasty ? l.symbol : l.option_symbol) === expected.symbol);
    requireThat(matched.length === 1, 'ORDER_LEGS_MISMATCH');
    const l = matched[0]!;
    requireThat(count.parse(l.quantity) === args.quantity && (tasty ? l.action : l.side) ===
      (tasty ? expected.side : expected.side === 'Buy to Open' ? 'buy_to_open' : 'sell_to_open'), 'ORDER_LEGS_MISMATCH');
    if (tasty) {
      const remaining = count.parse(l['remaining-quantity']);
      const executions = z.array(z.object({ quantity: count, 'fill-price': decimal, 'fill-id': brokerId.optional() })).parse(l.fills ?? []);
      const filled = executions.reduce((s, f) => s + f.quantity, 0);
      requireThat(filled <= args.quantity && remaining <= args.quantity, 'FILL_EVIDENCE_INVALID');
      if (filled + remaining !== args.quantity && !['CANCELED', 'REJECTED', 'EXPIRED'].includes(status)) status = 'UNKNOWN';
      if (['CANCELED', 'EXPIRED'].includes(status) && filled + remaining !== args.quantity &&
        (r['cancelled-size'] === undefined || filled + count.parse(r['cancelled-size']) !== args.quantity)) status = 'UNKNOWN';
      // A canceled remainder can be zero; only actual execution rows establish fills.
      if (!Array.isArray(l.fills) && remaining !== args.quantity) status = 'UNKNOWN';
      fills.push(filled);
      prices.push(filled ? executions.reduce((s, f) => s + f.quantity * f['fill-price'], 0) / filled : null);
    } else {
      const filled = count.parse(l.exec_quantity); requireThat(filled <= args.quantity, 'FILL_EVIDENCE_INVALID');
      fills.push(filled); prices.push(filled && l.avg_fill_price !== undefined ? decimal.parse(l.avg_fill_price) : null);
    }
  }
  if (new Set(fills).size !== 1) status = 'UNKNOWN';
  const filled = Math.min(...fills);
  if (status === 'FILLED' && filled !== args.quantity) status = 'UNKNOWN';
  if (status === 'WORKING' && filled > 0) status = 'PARTIALLY_FILLED';
  const fillPrice = filled > 0 && new Set(fills).size === 1 && prices.every(p => p !== null) ? prices.reduce<number>((s, p, n) =>
    s + p! * (args.legs[n]!.side === 'Sell to Open' ? 1 : -1), 0) : null;
  return { id, correlation: args.correlation, status, quantity: args.quantity, filled, fillPrice,
    credit: tasty ? decimal.parse(r.price) : null,
    ...(rawStatus === 'rejected' ? { rejectionReason: rejectionReason(broker, [tasty ? r['reject-reason'] : r.reason_description, r.errors]) } : {}),
    ...(r['replaces-order-id'] ? { parentId: brokerId.parse(r['replaces-order-id']) } : {}) };
}
