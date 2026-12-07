import { z } from 'zod';
import { digest, readBounded } from '../providers/infolytics.js';
import { labCommandSchema, labConfigSchema, labEventSchema } from './model.js';
import { SimulationLab } from './service.js';

export interface LabSecrets { LAB_ACCESS_KEY?: string; LAB_WEBHOOK_SECRET?: string; }
const encoder = new TextEncoder();
async function equal(a: string, b: string) {
  const x = await digest(a), y = await digest(b); let delta = 0;
  for (let i = 0; i < x.length; i++) delta |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return delta === 0;
}
export async function labSignature(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(value))), b => b.toString(16).padStart(2, '0')).join('');
}
const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
const json = (data: unknown, status = 200, extra: Record<string, string> = {}) => Response.json(data, { status, headers: { ...headers, ...extra } });
function cookie(value: string, secure: boolean, age: number) { return `uta_lab=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`; }
export async function labRequest(request: Request, lab: SimulationLab, secrets: LabSecrets, now = Date.now()): Promise<Response> {
  const url = new URL(request.url), secure = url.protocol === 'https:';
  if (url.search || url.hash) return json({ error: 'QUERY_NOT_ALLOWED' }, 400);
  if (!secure && !['127.0.0.1', 'localhost'].includes(url.hostname)) return json({ error: 'HTTPS_REQUIRED' }, 400);
  if (url.pathname === '/api/lab/health' && request.method === 'GET') return json({ mode: 'SIMULATION', brokerCallsPossible: false });
  const accessKey = secrets.LAB_ACCESS_KEY ?? '';
  if (accessKey.length < 32) return json({ error: 'PRIVATE_LAB_KEY_REQUIRED' }, 503);
  try {
    if (url.pathname === '/api/lab/webhook' && request.method === 'POST') {
      const secret = secrets.LAB_WEBHOOK_SECRET ?? '';
      const timestamp = request.headers.get('x-lab-timestamp') ?? '';
      if (secret.length < 32 || !/^\d{13}$/.test(timestamp) || Math.abs(now - Number(timestamp)) > 300_000) return json({ error: 'WEBHOOK_UNAUTHORIZED' }, 401);
      const raw = await readBounded(request, 16384);
      const expected = await labSignature(secret, `${timestamp}.${raw}`);
      if (!await equal(request.headers.get('x-lab-signature') ?? '', expected)) return json({ error: 'WEBHOOK_UNAUTHORIZED' }, 401);
      return json(await lab.receive(JSON.parse(raw)));
    }
    const bearer = request.headers.get('authorization');
    const agent = Boolean(bearer && await equal(bearer, `Bearer ${accessKey}`));
    const sameOrigin = request.headers.get('origin') === url.origin;
    if (request.method !== 'GET' && !agent && !sameOrigin) return json({ error: 'SAME_ORIGIN_REQUIRED' }, 403);
    if (url.pathname === '/api/lab/login' && request.method === 'POST') {
      const attempt = await lab.store.atomic(async tx => {
        const old = await tx.get<{ since: number; attempts: number }>('lab:loginAttempts');
        const next = !old || now - old.since >= 60_000 ? { since: now, attempts: 1 } : { since: old.since, attempts: old.attempts + 1 };
        await tx.put('lab:loginAttempts', next); return next.attempts;
      });
      if (attempt > 10) return json({ error: 'WAIT_ONE_MINUTE_BEFORE_RETRY' }, 429);
      const body = z.object({ key: z.string().min(32).max(256) }).strict().safeParse(JSON.parse(await readBounded(request, 1024)));
      if (!body.success || !await equal(body.data.key, accessKey)) return json({ error: 'INCORRECT_PRIVATE_ACCESS_KEY' }, 401);
      const payload = `${now + 8 * 3600_000}.${crypto.randomUUID()}`;
      const session = `${payload}.${await labSignature(accessKey, `${url.origin}:${payload}`)}`;
      const sessionHash = await digest(session);
      await lab.store.atomic(async tx => {
        const sessions = (await tx.get<{ hash: string; expires: number }[]>('lab:sessions') ?? []).filter(s => s.expires > now).slice(-19);
        await tx.put('lab:sessions', [...sessions, { hash: sessionHash, expires: now + 8 * 3600_000 }]);
      });
      return json({ authenticated: true }, 200, { 'Set-Cookie': cookie(session, secure, 8 * 3600) });
    }
    const session = (request.headers.get('cookie') ?? '').split(';').map(s => s.trim()).find(s => s.startsWith('uta_lab='))?.slice(8) ?? '';
    const [expires, nonce, signature, extra] = session.split('.');
    const sessionHash = await digest(session);
    const knownSession = await lab.store.atomic(async tx => (await tx.get<{ hash: string; expires: number }[]>('lab:sessions') ?? []).some(s => s.hash === sessionHash && s.expires > now));
    const loggedIn = knownSession && !extra && expires && nonce && signature && /^\d{13}$/.test(expires) && Number(expires) > now && Number(expires) <= now + 8 * 3600_000 && await equal(signature, await labSignature(accessKey, `${url.origin}:${expires}.${nonce}`));
    if (!agent && !loggedIn) return json({ error: 'SIGN_IN_REQUIRED' }, 401);
    if (url.pathname === '/api/lab/logout' && request.method === 'POST') {
      await lab.store.atomic(async tx => { await tx.put('lab:sessions', (await tx.get<{ hash: string; expires: number }[]>('lab:sessions') ?? []).filter(s => s.hash !== sessionHash && s.expires > now)); });
      return json({ signedOut: true }, 200, { 'Set-Cookie': cookie('', secure, 0) });
    }
    if (url.pathname === '/api/lab/schema' && request.method === 'GET') return json({ mode: 'SIMULATION', config: z.toJSONSchema(labConfigSchema), event: z.toJSONSchema(labEventSchema) });
    if (url.pathname === '/api/lab/state' && request.method === 'GET') return json(await lab.snapshot());
    if (url.pathname === '/api/lab/command' && request.method === 'POST') {
      const cmd = labCommandSchema.parse(JSON.parse(await readBounded(request, 65536)));
      if (cmd.command === 'status') return json(await lab.snapshot());
      if (cmd.command === 'configure') return json(await lab.configure(cmd.config, cmd.expectedRevision));
      return json(await lab.receive(cmd.event));
    }
    return json({ error: 'NOT_FOUND' }, 404);
  } catch (error) {
    // Never echo request bodies, validation details, secret values or exception traces.
    const code = error instanceof Error && /^[A-Z_]{3,80}$/.test(error.message) ? error.message : 'INVALID_REQUEST_CHECK_SCHEMA';
    return json({ error: code }, code === 'CONFIGURATION_CHANGED_RELOAD' || code === 'EVENT_ID_CONFLICT' ? 409 : 400);
  }
}
