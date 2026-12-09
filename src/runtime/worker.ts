import { Coordinator } from '../coordinator.js';
import { DurableStore, type Tx } from '../storage.js';
import { createEngine, type RuntimeSecrets } from './engine.js';
import { handleRequest } from '../control.js';

interface Storage {
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}
interface State { storage: Storage; blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>; }
interface Env extends RuntimeSecrets {
  COORDINATOR: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  CONTROL_TOKEN?: string; TRADE_ALERT_API_KEY?: string; WEBHOOK_SIGNING_SECRET?: string; WEBHOOK_ID?: string;
}
export class CoordinatorObject {
  private engine!: Coordinator;
  constructor(ctx: State, private env: Env) {
    const store = new DurableStore(ctx.storage);
    void ctx.blockConcurrencyWhile(async () => {
      await store.atomic(async tx => {
        const schema = await tx.get<number>('storageSchema');
        if (schema !== undefined && schema !== 2) throw new Error('UNSUPPORTED_STORAGE_SCHEMA');
        await tx.put('storageSchema', 2);
      });
      this.engine = await createEngine(store, {
        CONTROL_TOKEN: env.CONTROL_TOKEN, TRADE_ALERT_API_KEY: env.TRADE_ALERT_API_KEY, TRADE_ALERT_API_ORIGIN: env.TRADE_ALERT_API_ORIGIN,
        WEBHOOK_SIGNING_SECRET: env.WEBHOOK_SIGNING_SECRET, WEBHOOK_ID: env.WEBHOOK_ID,
        TRADIER_ACCESS_TOKEN: env.TRADIER_ACCESS_TOKEN, TASTYTRADE_CLIENT_SECRET: env.TASTYTRADE_CLIENT_SECRET,
        TASTYTRADE_REFRESH_TOKEN: env.TASTYTRADE_REFRESH_TOKEN,
        AGENT_ORIGIN: env.AGENT_ORIGIN, AGENT_OWNER_KEY: env.AGENT_OWNER_KEY, AGENT_REDIRECT_URIS: env.AGENT_REDIRECT_URIS,
      });
    });
  }
  fetch(request: Request): Promise<Response> {
    return handleRequest(request, this.engine, { controlToken: this.env.CONTROL_TOKEN ?? '',
      webhookSecret: this.env.WEBHOOK_SIGNING_SECRET ?? '', webhookId: this.env.WEBHOOK_ID ?? '',
      AGENT_ORIGIN: this.env.AGENT_ORIGIN, AGENT_OWNER_KEY: this.env.AGENT_OWNER_KEY, AGENT_REDIRECT_URIS: this.env.AGENT_REDIRECT_URIS });
  }
  async alarm(): Promise<void> { await this.engine.runDue(1); }
}
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.COORDINATOR.get(env.COORDINATOR.idFromName('personal-installation-v1')).fetch(request);
  },
};
