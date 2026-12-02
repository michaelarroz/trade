import type { Alert, BrokerOrder, Calendar, Config, OrderArgs, Preflight } from '../model.js';
export interface Broker {
  readonly simulation: boolean;
  calendar?(now: number): Promise<Calendar>;
  connect?(): Promise<unknown>;
  positionAbsent?(args: OrderArgs): Promise<boolean>;
  cancelUncertain?(correlation: string): Promise<boolean>;
  preflight(alert: Alert, config: Config, now: number): Promise<Preflight>;
  preview(args: OrderArgs): Promise<{ buyingPower: number; fees: number }>;
  submit(args: OrderArgs): Promise<BrokerOrder>;
  find(correlation: string, submittedAt: number): Promise<BrokerOrder[]>;
  get(id: string): Promise<BrokerOrder>;
  cancel(id: string): Promise<void>;
  replace(id: string, remaining: number, credit: number, correlation: string): Promise<BrokerOrder>;
}
