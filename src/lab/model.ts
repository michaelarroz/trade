import { z } from 'zod';

// This model has no broker transport or live activation capability.
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const money = z.number().finite().positive().max(1_000_000);
export const labStrategySchema = z.object({
  id, name: z.string().trim().min(1).max(60), enabled: z.boolean(),
  feed: id, instrument: z.enum(['STOCK', 'ETF', 'OPTION']),
  symbol: z.string().regex(/^[A-Z][A-Z0-9. -]{0,39}$/),
  quantity: z.number().int().min(0).max(1000), maxOrderUsd: money.nullable(),
  // A declarative rule: a BUY event for this exact feed, instrument and symbol.
  action: z.literal('BUY'),
}).strict().superRefine((s, ctx) => {
  if (s.enabled && (!s.quantity || s.maxOrderUsd === null)) ctx.addIssue({ code: 'custom', message: 'Enabled practice rules need quantity and a per-order limit.' });
});
export const labConfigSchema = z.object({
  version: z.literal(1), mode: z.literal('SIMULATION'), revision: z.number().int().positive(),
  paused: z.boolean(), maxExposureUsd: money.nullable(), strategies: z.array(labStrategySchema).max(30),
}).strict().superRefine((c, ctx) => {
  if (new Set(c.strategies.map(s => s.id)).size !== c.strategies.length) ctx.addIssue({ code: 'custom', message: 'Strategy IDs must be unique.' });
  if (!c.paused && c.maxExposureUsd === null) ctx.addIssue({ code: 'custom', message: 'Set a shared practice limit before resuming.' });
});
export type LabConfig = z.infer<typeof labConfigSchema>;
export type LabStrategy = z.infer<typeof labStrategySchema>;
export const labDefaults: LabConfig = { version: 1, mode: 'SIMULATION', revision: 1, paused: true, maxExposureUsd: null, strategies: [] };
export const labEventSchema = z.object({
  id, sourceTradeId: id, feed: id, synthetic: z.literal(true),
  occurredAt: z.iso.datetime(), expiresAt: z.iso.datetime(),
  instrument: z.enum(['STOCK', 'ETF', 'OPTION']), symbol: z.string().regex(/^[A-Z][A-Z0-9. -]{0,39}$/),
  action: z.literal('BUY'), price: money,
  expirationDate: z.iso.date().optional(),
}).strict().superRefine((e, ctx) => {
  if ((e.instrument === 'OPTION') !== Boolean(e.expirationDate)) ctx.addIssue({ code: 'custom', message: 'Only option events require an expiration date.' });
});
export type LabEvent = z.infer<typeof labEventSchema>;
export interface LabDecision {
  strategyId: string; strategyName: string; status: 'SIMULATED_FILL' | 'BLOCKED'; reason: string;
  quantity: number; simulatedPrice: number | null; reservedCents: number;
}
export interface LabReceipt { event: LabEvent; hash: string; at: number; revision: number; decisions: LabDecision[]; }
export interface LabSnapshot { config: LabConfig; reservedCents: number; receipts: LabReceipt[]; receiptCount: number; }
export const labCommandSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('status') }).strict(),
  z.object({ command: z.literal('configure'), expectedRevision: z.number().int().positive(), config: labConfigSchema }).strict(),
  z.object({ command: z.literal('event'), event: labEventSchema }).strict(),
]);

export function exampleLabConfig(revision = 1): LabConfig {
  return { version: 1, mode: 'SIMULATION', revision, paused: true, maxExposureUsd: 1000, strategies: [
    { id: 'practice-stock', name: 'Synthetic stock rule', enabled: false, feed: 'practice', instrument: 'STOCK', symbol: 'DEMO', quantity: 1, maxOrderUsd: 100, action: 'BUY' },
    { id: 'practice-etf', name: 'Synthetic ETF rule', enabled: false, feed: 'practice', instrument: 'ETF', symbol: 'FUND', quantity: 1, maxOrderUsd: 100, action: 'BUY' },
    { id: 'practice-option', name: 'Synthetic long-option rule', enabled: false, feed: 'practice', instrument: 'OPTION', symbol: 'DEMO CALL', quantity: 1, maxOrderUsd: 200, action: 'BUY' },
  ] };
}
