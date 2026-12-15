import { PaperRuntime, type PaperSecrets, type PaperTx } from './runtime.js';
import { digest, readBounded } from '../providers/alert-api.js';
import { requireThat, safeError } from '../model.js';
interface Env extends PaperSecrets { PAPER: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } }; }
export class PaperCoordinatorObject {
  private runtime: PaperRuntime;
  constructor(state: { storage: { transaction<T>(fn: (tx: PaperTx) => Promise<T>): Promise<T> } }, private env: Env) {
    this.runtime = new PaperRuntime({ atomic: fn => state.storage.transaction(fn) }, env);
  }
  async fetch(request: Request) {
    try {
      requireThat(this.env.PAPER_CONTROL_TOKEN.length >= 32 && await digest(request.headers.get('authorization') ?? '') ===
        await digest(`Bearer ${this.env.PAPER_CONTROL_TOKEN}`), 'UNAUTHORIZED');
      const body = JSON.parse(await readBounded(request));
      requireThat(Object.keys(body).length === 1 && ['start', 'pause', 'status', 'tick'].includes(body.command), 'INVALID_PAPER_COMMAND');
      if (body.command === 'start') return Response.json(await this.runtime.start());
      if (body.command === 'pause') return Response.json(await this.runtime.pause());
      if (body.command === 'tick') await this.runtime.tick();
      return Response.json(await this.runtime.status());
    } catch (e) { return Response.json({ error: safeError(e), paperTrading: true }, { status: 400 }); }
  }
  async alarm() { await this.runtime.tick(); }
}
export default {
  fetch(request: Request, env: Env) { return env.PAPER.get(env.PAPER.idFromName('tradier-paper-v1')).fetch(request); },
  async scheduled(_event: unknown, env: Env) {
    const response = await env.PAPER.get(env.PAPER.idFromName('tradier-paper-v1')).fetch(new Request('https://paper.internal/control', {
      method: 'POST', headers: { Authorization: `Bearer ${env.PAPER_CONTROL_TOKEN}` }, body: JSON.stringify({ command: 'tick' }) }));
    if (!response.ok) throw Error('PAPER_SCHEDULE_FAILED');
  },
};
