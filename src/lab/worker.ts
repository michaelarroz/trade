import { DurableStore, type Tx } from '../storage.js';
import { SimulationLab } from './service.js';
import { labRequest, type LabSecrets } from './http.js';

interface LabEnv extends LabSecrets {
  LAB: { idFromName(name: string): unknown; get(id: unknown): { fetch(request: Request): Promise<Response> } };
  ASSETS: { fetch(request: Request): Promise<Response> };
}
export class SimulationLabObject {
  private lab: SimulationLab;
  constructor(ctx: { storage: { transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> } }, private env: LabEnv) {
    this.lab = new SimulationLab(new DurableStore(ctx.storage));
  }
  fetch(request: Request) { return labRequest(request, this.lab, this.env); }
}
export const labSecurityHeaders = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Cache-Control': 'no-store', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};
export default {
  async fetch(request: Request, env: LabEnv) {
    const url = new URL(request.url);
    let response: Response;
    if (url.pathname.startsWith('/api/')) response = await env.LAB.get(env.LAB.idFromName('internal-simulation-v1')).fetch(request);
    else if (!['GET', 'HEAD'].includes(request.method)) response = new Response('Method not allowed', { status: 405 });
    else response = await env.ASSETS.fetch(request);
    const result = new Response(response.body, response);
    for (const [key, value] of Object.entries(labSecurityHeaders)) result.headers.set(key, value);
    return result;
  },
};
