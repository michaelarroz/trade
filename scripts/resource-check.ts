import { LocalStore } from '../src/runtime/local-store.js';
import type { Store, Tx } from '../src/storage.js';
import { Coordinator } from '../src/coordinator.js';
import { AlertApiProvider } from '../src/providers/alert-api.js';
import { SimulationBroker } from '../src/brokers/simulation.js';
import { start, snapshot, simulationConfig, calendar, notification } from '../test/helpers.js';

const database = new LocalStore(':memory:');
let reads = 0, writes = 0, transactions = 0, fetches = 0, tasks = 0;
const metered: Store = { atomic: fn => database.atomic(async raw => {
  transactions++;
  const tx: Tx = { ...raw,
    get: async <T>(k: string) => { reads++; return raw.get<T>(k); },
    put: async (k, v) => { writes++; return raw.put(k, v); },
    delete: async k => { writes++; return raw.delete(k); },
    list: async <T>(opts: { prefix: string }) => { const rows = await raw.list<T>(opts); reads += rows.size; return rows; },
  };
  const result = await fn(tx);
  await tx.list({ prefix: 'task:' }); // Model DurableStore's earliest-alarm scan.
  return result;
}) };
let now = start, enabled = false;
const provider = new AlertApiProvider(metered, 'resource-simulation-fixture', 'https://alerts.example.com', async () => {
  fetches++; return Response.json({ ...snapshot(now), data: enabled ? snapshot(now).data : [] });
});
const engine = new Coordinator(metered, provider, new SimulationBroker(metered), calendar, () => now);
await engine.configure({ ...simulationConfig(), paused: true }, 1);
await engine.baseline(); enabled = true; now += 30000;
await engine.receive({ id: 'test', type: 'webhook.test', webhookId: 'fixture' }, 'fixture');
await engine.pause(false);
const cpu = process.cpuUsage(); const begin = performance.now();
for (let n = 0; n < 100; n++) await engine.receive(notification(`resource-${n}`, now), `hash-${n}`);
for (let n = 0; n < 110; n++) { tasks += await engine.runDue(20); now += 15000; }
const elapsed = performance.now() - begin, used = process.cpuUsage(cpu);
const state = await engine.snapshot();
const result = {
  simulationOnly: true, scenario: '100 notifications; 8/8 base split; working until cancellation deadline',
  feedFetches: fetches, tasksExecuted: tasks, transactions, applicationRowReads: reads, applicationRowWrites: writes,
  localElapsedMs: Math.round(elapsed), localCpuMs: Math.round((used.user + used.system) / 1000),
  finalStates: state.intents.map(i => i.state),
  referenceFreeDailyLimits: { rowReads: 5000000, rowWrites: 100000, durableObjectRequests: 100000 },
  fitsReferenceRowBudgetInThisFreshDatabase: reads < 5000000 && writes < 100000,
  cloudReadiness: 'BLOCKED: local CPU is not Cloudflare CPU; storage accounting, retained state, latency, abuse and account-wide load remain unmeasured',
};
console.log(JSON.stringify(result, null, 2)); database.close();
