import { createServer, type IncomingMessage } from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { providerOrigin } from '../providers/alert-api.js';

const paths = {
  description: '/api/bot', alerts: '/api/bot/alerts', webhook: '/api/bot/webhook',
  verify: '/api/bot/webhook/verify', test: '/api/bot/webhook/test',
} as const;
const connectionSchema = z.object({
  format: z.literal('open-source-tradebot-connection-v1'),
  strategy: z.literal('overnight-condor-v1'),
  apiOrigin: z.string().max(2048),
  apiKey: z.string().min(16).max(1024).regex(/^[\x21-\x7e]+$/),
  endpoints: z.object({ description: z.string(), alerts: z.string(), webhook: z.string(),
    verify: z.string(), test: z.string() }).strict(),
}).strict();

export function parseProviderImport(text: string): { origin: string; key: string } {
  if (Buffer.byteLength(text) > 16384) throw new Error('INVALID_CONNECTION_BLOCK');
  const trimmed = text.trim();
  const json = trimmed.startsWith('```json\n') && trimmed.endsWith('\n```') ? trimmed.slice(8, -4) : trimmed;
  const data = connectionSchema.parse(JSON.parse(json));
  const origin = providerOrigin(data.apiOrigin);
  if (Object.entries(paths).some(([name, path]) => data.endpoints[name as keyof typeof paths] !== origin + path)) {
    throw new Error('CONNECTION_ENDPOINT_MISMATCH');
  }
  return { origin, key: data.apiKey };
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
async function body(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 32768) throw new Error('BODY_TOO_LARGE');
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

const style = `:root{color-scheme:dark;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0a0a0c;color:#f5f5f7}
body{max-width:620px;margin:64px auto;padding:0 24px;line-height:1.6}h1{font-size:32px;line-height:1.2;letter-spacing:-.025em}
p{color:#b7b7bf}label{display:block;margin:28px 0 10px;font-weight:600}textarea{box-sizing:border-box;width:100%;min-height:200px;background:#141416;color:#f5f5f7;border:1px solid #606068;border-radius:12px;padding:16px;font:inherit;font-size:16px;line-height:1.5;resize:vertical}
button{display:block;margin-top:20px;min-height:48px;background:#0064d8;color:white;border:0;border-radius:12px;padding:12px 22px;font-size:16px;font-weight:600;cursor:pointer}
:focus-visible{outline:3px solid #82b7ff;outline-offset:4px}small{display:block;color:#a1a1aa;margin-top:32px}::selection{background:#0064d8;color:white}
@media(max-width:480px){body{margin-top:32px}h1{font-size:28px}}`;
function page(content: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Connect your alert feed · Open Source Tradebot</title><style>${style}</style></head><body>${content}<small>Independent software. No financial advice. You control your bot and are responsible for its settings and trades.</small></body></html>`;
}

/** Ephemeral local credential entry only; never mounted in the publisher or Worker. */
export async function startProviderImport(options: {
  save: (connection: { origin: string; key: string }) => Promise<void>;
  lifetimeMs?: number;
}): Promise<{ url: string; completed: Promise<'saved' | 'expired' | 'closed'>; close: () => void }> {
  const csrf = randomBytes(32).toString('hex'), session = randomBytes(32).toString('hex');
  let origin = '', consumed = false, busy = false;
  let finish: (result: 'saved' | 'expired' | 'closed') => void = () => undefined;
  const completed = new Promise<'saved' | 'expired' | 'closed'>(resolve => { finish = resolve; });
  const expires = Date.now() + Math.min(options.lifetimeMs ?? 600000, 600000);
  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'strict-origin');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    response.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const reply = (status: number, title: string, message: string) => response.writeHead(status).end(page(`<h1>${title}</h1><p>${message}</p>`));
    if (request.headers.host !== new URL(origin).host) { reply(403, 'Request blocked', 'Open the setup address supplied by your agent.'); return; }
    if (Date.now() >= expires || consumed) { reply(410, 'Setup window closed', 'Ask your setup agent to check whether the connection was saved.'); return; }
    if (request.method === 'GET' && request.url === '/') {
      response.setHeader('Set-Cookie', `tradebot_import=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=600`);
      response.end(page(`<h1>Connect your alert feed</h1><p>Copy the private connection block from your alert provider and paste it below. It contains your API key. Keep it out of AI chats.</p><form method="post" action="/import" autocomplete="off"><input type="hidden" name="csrf" value="${csrf}"><label for="connection">Private connection block</label><textarea id="connection" name="connection" required maxlength="16384" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" aria-describedby="privacy"></textarea><p id="privacy">Saved only in this computer’s bot installation. Your agent receives a success result, not the pasted text. This does not register a webhook, upload credentials or enable trading.</p><button type="submit">Save connection</button></form>`)); return;
    }
    if (request.method !== 'POST' || request.url !== '/import') { reply(404, 'Page not found', 'Use the setup address supplied by your agent.'); return; }
    const cookie = request.headers.cookie?.split(';').map(v => v.trim()).find(v => v.startsWith('tradebot_import='))?.slice(16) ?? '';
    if (request.headers.origin !== origin || !equal(cookie, session) ||
      request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') {
      reply(403, 'Request blocked', 'Return to the original setup window.'); return;
    }
    if (busy) { reply(409, 'Save already in progress', 'Wait for your setup agent to confirm the result.'); return; }
    busy = true;
    try {
      const fields = new URLSearchParams(await body(request));
      if (!equal(fields.get('csrf') ?? '', csrf) || fields.getAll('csrf').length !== 1 || fields.getAll('connection').length !== 1) {
        reply(403, 'Request blocked', 'Return to the original setup window.'); return;
      }
      const connection = parseProviderImport(fields.get('connection') ?? '');
      if (Date.now() >= expires) { reply(410, 'Setup window expired', 'Ask your setup agent to open a fresh window.'); return; }
      await options.save(connection);
      consumed = true;
      response.setHeader('Set-Cookie', 'tradebot_import=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
      response.setHeader('Connection', 'close');
      // Browsers can preconnect unused sockets. Close those after the success
      // document is flushed so the one-shot CLI cannot linger indefinitely.
      response.once('finish', () => server.closeAllConnections());
      reply(200, 'Connection saved privately', 'Return to your setup agent. It will verify the API and guide webhook setup. Trading remains off.');
      finish('saved'); clearTimeout(timer); server.close();
    } catch {
      reply(400, 'Connection not saved', 'Check that you copied the complete supported connection block. If a different feed is already configured, ask your setup agent to review the change. Your key has not been displayed.');
    } finally { busy = false; }
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('LOCAL_IMPORT_UNAVAILABLE');
  origin = `http://127.0.0.1:${address.port}`;
  const timer = setTimeout(() => { consumed = true; finish('expired'); server.closeAllConnections(); server.close(); }, Math.max(1, expires - Date.now()));
  return { url: origin + '/', completed, close: () => { consumed = true; clearTimeout(timer); finish('closed'); server.closeAllConnections(); server.close(); } };
}
