import type { Alert, BrokerOrder, Config, OrderArgs, Preflight } from '../model.js';
export interface Broker {
  readonly simulation: true;
  preflight(alert: Alert, config: Config, now: number): Promise<Preflight>;
  preview(args: OrderArgs): Promise<{ buyingPower: number; fees: number }>;
  submit(args: OrderArgs): Promise<BrokerOrder>;
  find(correlation: string, submittedAt: number): Promise<BrokerOrder[]>;
  get(id: string): Promise<BrokerOrder>;
  cancel(id: string): Promise<void>;
  replace(id: string, remaining: number, credit: number, correlation: string): Promise<BrokerOrder>;
}
