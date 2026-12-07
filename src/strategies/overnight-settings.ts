import { z } from 'zod';

// These are Overnight Options policy settings, not framework-wide broker restrictions.
export const quantity = z.number().int().min(0).max(10000);
const price = z.number().positive().max(10000);
export const pricingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('UNSET') }).strict(),
  z.object({ kind: z.literal('MARKET') }).strict(),
  z.object({ kind: z.literal('LADDER'), start: price, decrement: price,
    intervalSeconds: z.number().int().min(5).max(3600), floors: z.object({ SPX: price, RUT: price }).strict(),
  }).strict().refine(p => p.start >= Math.max(p.floors.SPX, p.floors.RUT)),
]);
export const overnightSettingsSchema = z.object({
  quantities: z.object({ SPX: quantity, RUT: quantity }).strict(),
  supportedLevels: z.array(z.string().regex(/^Level [1-9][0-9]?$/)).min(1).max(99),
  pricing: pricingSchema,
  timing: z.object({ openMinutesAfterClose: z.number().int().min(-120).max(180),
    entryMinutesAfterClose: z.number().int().min(-120).max(180),
    cancelMinutesAfterClose: z.number().int().min(-120).max(180),
  }).strict().refine(t => t.openMinutesAfterClose < t.entryMinutesAfterClose &&
    t.entryMinutesAfterClose <= t.cancelMinutesAfterClose).nullable(),
  risk: z.object({ maxQuoteAgeSeconds: z.number().int().min(1).max(300),
    maxContracts: quantity, maxDefinedLoss: z.number().positive(),
    maxFees: z.number().nonnegative(), buyingPowerReserve: z.number().nonnegative(),
  }).strict().nullable(),
}).strict();

export const overnightExecutionModes = { tradier: 'MARKET', tastytrade: 'LADDER' } as const;
