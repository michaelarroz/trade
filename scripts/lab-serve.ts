import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { LocalStore } from '../src/runtime/local-store.js';
import { SimulationLab } from '../src/lab/service.js';
import { labRequest } from '../src/lab/http.js';
import { labSecurityHeaders } from '../src/lab/worker.js';

// Local-only convenience: no credentials or live configuration are read.
const port = Number(process.env.LAB_PORT ?? 8790);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('INVALID_LAB_PORT');
const origin = `http://127.0.0.1:${port}`;
await mkdir('.local', { recursive: true, mode: 0o700 });
const store = new LocalStore('.local/simulation-lab.sqlite');
const lab = new SimulationLab(store);
const secrets = { LAB_ACCESS_KEY: randomBytes(32).toString('hex') };
const files: Record<string, [string, string]> = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/app.css': ['app.css', 'text/css'] };
const server = createServer(async (incoming, outgoing) => {
  try {
    if (incoming.headers.host !== `127.0.0.1:${port}` || !incoming.url?.startsWith('/') || incoming.url.startsWith('//')) { outgoing.writeHead(403).end(); return; }
    const chunks: Buffer[] = []; let length = 0;
    for await (const chunk of incoming) { length += chunk.length; if (length > 65536) { outgoing.writeHead(413).end(); return; } chunks.push(chunk); }
    const method = incoming.method ?? 'GET', url = new URL(incoming.url, origin);
    const request = new Request(url, { method, headers: new Headers(incoming.headers as Record<string, string>),
      ...(method === 'GET' || method === 'HEAD' ? {} : { body: Buffer.concat(chunks).toString() }) });
    let response: Response;
    if (url.pathname === '/api/lab/health' && method === 'GET') response = Response.json({ mode: 'SIMULATION', brokerCallsPossible: false, localAccess: true });
    else if (url.pathname === '/api/lab/local-session' && method === 'POST' && incoming.headers.origin === origin) {
      response = await labRequest(new Request(`${origin}/api/lab/login`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ key: secrets.LAB_ACCESS_KEY }) }), lab, secrets);
    } else if (url.pathname.startsWith('/api/')) response = await labRequest(request, lab, secrets);
    else if ((method === 'GET' || method === 'HEAD') && !url.search && files[url.pathname]) {
      const [file, contentType] = files[url.pathname]!;
      response = new Response(await readFile(`dist/lab-ui/${file}`), { headers: { 'Content-Type': contentType } });
    } else response = new Response('Not found', { status: 404 });
    const responseHeaders: Record<string, string> = { ...labSecurityHeaders };
    response.headers.forEach((value, name) => { responseHeaders[name] = value; });
    outgoing.writeHead(response.status, responseHeaders);
    outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
  } catch { outgoing.writeHead(500).end('LOCAL_SIMULATION_ERROR'); }
});
server.listen(port, '127.0.0.1', () => console.log(`Internal simulation: ${origin}. Separate SQLite storage; no broker credentials or orders.`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { store.close(); process.exit(0); }));
