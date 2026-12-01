import type { Broker } from './types.js';
import { type Alert, type BrokerOrder, type Config, type OrderArgs, type Preflight, requireThat, Blocked } from '../model.js';
import { type Store, key } from '../storage.js';

/** This broker never makes network calls. Evidence is deliberately synthetic. */
export class SimulationBroker implements Broker {
  readonly simulation = true as const;
  failAfterAccept = false;
  hideHistory = false;
  constructor(private readonly store: Store, private readonly autoFill = false) {}
  async preflight(a: Alert, _config: Config, now: number): Promise<Preflight> {
    return { buyingPower: 100000, permissions: true, existingExposure: false, feesPerCondor: 4,
      contracts: Object.values(a.strikes).map((strike, n) => ({
        symbol: `SIM-${a.symbol}W-${a.expirationDate}-${n < 2 ? 'P' : 'C'}-${strike}`,
        index: a.symbol, root: `${a.symbol}W`, expiration: a.expirationDate, settlement: 'PM',
        strike, right: n < 2 ? 'put' : 'call', multiplier: 100, tick: 0.05,
        bid: 1, ask: 2, quotedAt: now, realtime: true, tradableUntil: now + 3600000,
      })) };
  }
  async preview(args: OrderArgs) { return { buyingPower: args.quantity * 500, fees: args.quantity * 4 }; }
  async submit(args: OrderArgs): Promise<BrokerOrder> {
    const order: BrokerOrder = { id: `sim-${crypto.randomUUID()}`, correlation: args.correlation,
      status: this.autoFill ? 'FILLED' : 'WORKING', quantity: args.quantity,
      filled: this.autoFill ? args.quantity : 0, fillPrice: this.autoFill ? args.credit : null, credit: args.credit };
    await this.store.atomic(tx => tx.put(key('simorder', order.id), order));
    if (this.failAfterAccept) throw new Blocked('SIMULATED_RESPONSE_LOST');
    return order;
  }
  async find(correlation: string, _submittedAt: number): Promise<BrokerOrder[]> {
    if (this.hideHistory) return [];
    return this.store.atomic(async tx => [...(await tx.list<BrokerOrder>({ prefix: 'simorder:' })).values()].filter(o => o.correlation === correlation));
  }
  async get(id: string): Promise<BrokerOrder> {
    const order = await this.store.atomic(tx => tx.get<BrokerOrder>(key('simorder', id)));
    requireThat(order, 'SIM_ORDER_NOT_FOUND'); return order;
  }
  async cancel(id: string): Promise<void> {
    await this.store.atomic(async tx => {
      const o = await tx.get<BrokerOrder>(key('simorder', id)); requireThat(o, 'SIM_ORDER_NOT_FOUND');
      if (['WORKING', 'PARTIALLY_FILLED'].includes(o.status)) await tx.put(key('simorder', id), { ...o, status: 'CANCELED' });
    });
  }
  async replace(id: string, remaining: number, credit: number, correlation: string): Promise<BrokerOrder> {
    return this.store.atomic(async tx => {
      const o = await tx.get<BrokerOrder>(key('simorder', id)); requireThat(o, 'SIM_ORDER_NOT_FOUND');
      requireThat(['WORKING', 'PARTIALLY_FILLED'].includes(o.status) && remaining === o.quantity - o.filled && remaining > 0, 'REPLACE_RACE');
      await tx.put(key('simorder', id), { ...o, status: 'CANCELED' });
      const next: BrokerOrder = { id: `sim-${crypto.randomUUID()}`, parentId: id, correlation, status: 'WORKING',
        quantity: remaining, filled: 0, fillPrice: null, credit };
      await tx.put(key('simorder', next.id), next); return next;
    });
  }
  async setEvidence(id: string, changes: Partial<BrokerOrder>): Promise<void> {
    const o = await this.get(id); await this.store.atomic(tx => tx.put(key('simorder', id), { ...o, ...changes }));
  }
}
