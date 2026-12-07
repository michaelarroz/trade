import type { Store } from '../storage.js';
import { key } from '../storage.js';
import { digest } from '../providers/infolytics.js';
import { requireThat } from '../model.js';
import { labConfigSchema, labDefaults, labEventSchema, type LabConfig, type LabReceipt, type LabDecision, type LabSnapshot } from './model.js';

export class SimulationLab {
  constructor(readonly store: Store, private now: () => number = Date.now) {}
  async snapshot(): Promise<LabSnapshot> {
    return this.store.atomic(async tx => ({ config: await tx.get<LabConfig>('lab:config') ?? labDefaults,
      reservedCents: await tx.get<number>('lab:reserved') ?? 0,
      receiptCount: await tx.get<number>('lab:count') ?? 0,
      receipts: (await tx.get<LabReceipt[]>('lab:recent') ?? []).slice().reverse(),
    }));
  }
  async configure(raw: unknown, expectedRevision: number): Promise<LabConfig> {
    const config = labConfigSchema.parse(raw);
    return this.store.atomic(async tx => {
      const old = await tx.get<LabConfig>('lab:config') ?? labDefaults;
      requireThat(old.revision === expectedRevision && config.revision === expectedRevision, 'CONFIGURATION_CHANGED_RELOAD');
      const reserved = await tx.get<number>('lab:reserved') ?? 0;
      requireThat(config.maxExposureUsd === null ? reserved === 0 : Math.round(config.maxExposureUsd * 100) >= reserved, 'LIMIT_BELOW_RESERVED_EXPOSURE');
      const updated = { ...config, revision: old.revision + 1 };
      await tx.put('lab:config', updated); return updated;
    });
  }
  async receive(raw: unknown): Promise<{ duplicate: boolean; receipt: LabReceipt }> {
    const event = labEventSchema.parse(raw), now = this.now();
    const hash = await digest(JSON.stringify(event));
    return this.store.atomic(async tx => {
      const receiptKey = key('lab', 'receipt', event.feed, event.id);
      const old = await tx.get<LabReceipt>(receiptKey);
      if (old) { requireThat(old.hash === hash, 'EVENT_ID_CONFLICT'); return { duplicate: true, receipt: old }; }
      const count = await tx.get<number>('lab:count') ?? 0;
      requireThat(count < 5000, 'SIMULATION_RECEIPT_CAP_REACHED');
      requireThat(Date.parse(event.occurredAt) <= now + 30_000 && Date.parse(event.occurredAt) >= now - 300_000, 'STALE_OR_FUTURE_EVENT');
      requireThat(Date.parse(event.expiresAt) > now && Date.parse(event.expiresAt) <= Date.parse(event.occurredAt) + 300_000, 'EVENT_EXPIRED_OR_INVALID_WINDOW');
      if (event.expirationDate) requireThat(event.expirationDate > new Date(now).toISOString().slice(0, 10), 'OPTION_EXPIRATION_REQUIRES_FUTURE_DATE');
      const config = await tx.get<LabConfig>('lab:config') ?? labDefaults;
      let reserved = await tx.get<number>('lab:reserved') ?? 0;
      const sourceKey = key('lab', 'source', event.feed, event.sourceTradeId);
      const sourceConsumed = await tx.get<boolean>(sourceKey);
      const decisions: LabDecision[] = [];
      // Stable ID order gives deterministic priority when strategies share the same event and limit.
      for (const s of config.strategies.slice().sort((a, b) => a.id.localeCompare(b.id))) {
        if (s.feed !== event.feed || s.instrument !== event.instrument || s.symbol !== event.symbol) continue;
        const cents = Math.ceil(event.price * s.quantity * (event.instrument === 'OPTION' ? 100 : 1) * 100);
        const reason = sourceConsumed ? 'SOURCE_ALREADY_CONSUMED' : config.paused ? 'INSTALLATION_PAUSED' : !s.enabled ? 'STRATEGY_PAUSED'
          : !s.quantity || s.maxOrderUsd === null || config.maxExposureUsd === null ? 'SETTINGS_REQUIRED'
          : cents > Math.round(s.maxOrderUsd * 100) ? 'STRATEGY_LIMIT' : reserved + cents > Math.round(config.maxExposureUsd * 100) ? 'SHARED_LIMIT' : 'SYNTHETIC_PRICE_ASSUMED_FULL_FILL';
        const filled = reason === 'SYNTHETIC_PRICE_ASSUMED_FULL_FILL';
        if (filled) reserved += cents;
        decisions.push({ strategyId: s.id, strategyName: s.name, status: filled ? 'SIMULATED_FILL' : 'BLOCKED', reason,
          quantity: filled ? s.quantity : 0, simulatedPrice: filled ? event.price : null, reservedCents: filled ? cents : 0 });
      }
      const receipt: LabReceipt = { event, hash, at: now, revision: config.revision, decisions };
      await tx.put(receiptKey, receipt); await tx.put(sourceKey, true);
      await tx.put('lab:reserved', reserved); await tx.put('lab:count', count + 1);
      const recent = await tx.get<LabReceipt[]>('lab:recent') ?? [];
      await tx.put('lab:recent', [...recent, receipt].slice(-100));
      return { duplicate: false, receipt };
    });
  }
}
