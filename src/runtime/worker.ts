import { Coordinator } from '../coordinator.js';
import { DurableStore, type Tx } from '../storage.js';
import { InfolyticsProvider } from '../providers/infolytics.js';
import { SimulationBroker } from '../brokers/simulation.js';
import { handleRequest } from '../control.js';

interface Storage {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
interface State { storage: Storage; blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>; }
interface Env {
  COORDINATOR: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  CONTROL_TOKEN?: string; TRADE_ALERT_API_KEY?: string; WEBHOOK_SIGNING_SECRET?: string; WEBHOOK_ID?: string;
}
export class CoordinatorObject {
  private engine: Coordinator;
  constructor(ctx: State, private env: Env) {
    const store = new DurableStore(ctx.storage);
    // No live calendar ships. A Worker can validate receipts and baseline real feed data,
    // but cannot fabricate live sessions. Local fixtures drive deterministic simulation.
    this.engine = new Coordinator(store, new InfolyticsProvider(store, env.TRADE_ALERT_API_KEY ?? ''),
      new SimulationBroker(store), { simulationOnly: true, sessions: [] });
    void ctx.blockConcurrencyWhile(async () => {
      await store.atomic(async tx => {
        const schema = await tx.get<number>('storageSchema');
        if (schema !== undefined && schema !== 1) throw new Error('UNSUPPORTED_STORAGE_SCHEMA');
        await tx.put('storageSchema', 1);
      });
    });
  }
  fetch(request: Request): Promise<Response> {
    return handleRequest(request, this.engine, { controlToken: this.env.CONTROL_TOKEN ?? '',
      webhookSecret: this.env.WEBHOOK_SIGNING_SECRET ?? '', webhookId: this.env.WEBHOOK_ID ?? '' });
  }
  async alarm(): Promise<void> { await this.engine.runDue(5); }
}
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.COORDINATOR.get(env.COORDINATOR.idFromName('personal-installation-v1')).fetch(request);
  },
};
