import { z } from 'zod';
import { overnightSettingsSchema, overnightExecutionModes } from './strategies/overnight-settings.js';

export const indices = ['SPX', 'RUT'] as const;
export type Index = typeof indices[number];
export const indexSchema = z.enum(indices);
export const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(v); return Number.isFinite(d.valueOf()) && d.toISOString().slice(0, 10) === v;
});
export const instant = z.iso.datetime({ offset: true });
const id = z.string().min(1).max(200);
export const alertSchema = z.object({
  eventId: id, sourceTradeId: id, symbol: indexSchema,
  alertDate: dateSchema, expirationDate: dateSchema,
  level: z.string().regex(/^Level [1-9][0-9]?$/),
  strikes: z.object({ putBuy: z.number().positive(), putSell: z.number().positive(),
    callSell: z.number().positive(), callBuy: z.number().positive() }).strict(),
  status: z.enum(['open', 'settled', 'expired']), action: z.enum(['TRADE', 'SKIP']),
  appAction: z.enum(['TRADE', 'SKIP']).optional(), reason: z.string().max(100), expiresAt: instant,
});
export type Alert = z.infer<typeof alertSchema>;
export const snapshotSchema = z.object({
  version: z.literal(1), generatedAt: instant, pollingIntervalSeconds: z.number().int().min(30),
  data: z.array(z.object({ symbol: indexSchema, alert: alertSchema.nullable() })).max(2),
}).superRefine((s, ctx) => {
  if (new Set(s.data.map(r => r.symbol)).size !== s.data.length ||
      s.data.some(r => r.alert && r.symbol !== r.alert.symbol))
    ctx.addIssue({ code: 'custom', message: 'Invalid symbol mapping' });
});
export type Snapshot = z.infer<typeof snapshotSchema>;
export const configSchema = z.object({
  schemaVersion: z.literal(2), revision: z.number().int().positive(),
  mode: z.enum(['SIMULATION', 'LIVE']), liveEnabled: z.boolean(),
  strategy: z.literal('overnight-condor-v1'), paused: z.boolean(),
  broker: z.enum(['tradier', 'tastytrade']), environment: z.enum(['sandbox', 'production']),
  accountId: z.string().regex(/^[A-Za-z0-9-]{1,40}$/).nullable(),
  strategySettings: overnightSettingsSchema,
}).strict().refine(c => c.strategySettings.pricing.kind === 'UNSET' ||
  c.strategySettings.pricing.kind === overnightExecutionModes[c.broker])
  .refine(c => c.mode === 'LIVE' ? c.environment === 'production' : !c.liveEnabled);
export type Config = z.infer<typeof configSchema>;
export const defaultConfig: Config = {
  schemaVersion: 2, revision: 1, mode: 'SIMULATION', liveEnabled: false,
  strategy: 'overnight-condor-v1', paused: true, broker: 'tradier', environment: 'sandbox',
  accountId: null, strategySettings: { quantities: { SPX: 0, RUT: 0 }, supportedLevels: ['Level 1', 'Level 2', 'Level 3', 'Level 4'],
  pricing: { kind: 'UNSET' }, timing: null },
};
export class Blocked extends Error {
  constructor(public readonly code: string, public readonly retryAt?: number) { super(code); }
}
export function requireThat(value: unknown, code: string): asserts value {
  if (!value) throw new Blocked(code);
}
export function safeError(e: unknown): string { return e instanceof Blocked ? e.code : 'INVALID_OR_UNVERIFIED_DATA'; }
export function masked(account: string | null): string | null { return account ? `***${account.slice(-4)}` : null; }
export type OrderStatus = 'PENDING' | 'WORKING' | 'PARTIALLY_FILLED' | 'FILLED' | 'CANCELED' | 'REJECTED' | 'EXPIRED' | 'UNKNOWN';
export interface Leg { symbol: string; side: 'Buy to Open' | 'Sell to Open'; quantity: number; }
export interface OrderArgs {
  index: Index; expiration: string; quantity: number; legs: Leg[]; credit: number | null;
  correlation: string; accountId: string; broker: Config['broker']; environment: Config['environment'];
}
export interface BrokerOrder {
  id: string; correlation: string; status: OrderStatus; quantity: number; filled: number;
  fillPrice: number | null; credit: number | null; parentId?: string;
  rejectionReason?: 'INSUFFICIENT_BUYING_POWER' | 'OTHER';
}
export interface Contract {
  symbol: string; index: Index; root: string; expiration: string; settlement: 'PM' | 'AM' | 'UNKNOWN';
  strike: number; right: 'put' | 'call'; multiplier: number; tick: number;
  bid: number; ask: number; quotedAt: number; realtime: boolean; tradableUntil: number;
}
export interface Preflight { contracts: Contract[]; buyingPower: number; permissions: boolean;
  existingExposure: boolean; feesPerCondor: number; }
export interface Session { entrySessionEndsAt?: string; date: string; close: string; next: string; }
export interface Calendar { sessions: Session[]; simulationOnly: boolean; }
