import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { harness, signed, notification, secrets, calendar } from '../test/helpers.js';
import { handleRequest, control } from '../src/control.js';
import { Coordinator } from '../src/coordinator.js';
import { LocalStore } from '../src/runtime/local-store.js';
import { AlertApiProvider } from '../src/providers/alert-api.js';
import { SimulationBroker } from '../src/brokers/simulation.js';

const dir = await mkdtemp(join(tmpdir(), 'uta-simulation-'));
const path = join(dir, 'state.sqlite');
const h = await harness(path, true);
const receipt = await handleRequest(await signed(notification(), h.now()), h.engine, secrets, h.now());
await h.engine.runDue();
h.advance(); await h.engine.runDue(); h.advance(); await h.engine.runDue();
const before = await h.engine.snapshot();
h.store.close();
const store = new LocalStore(path);
const engine = new Coordinator(store, new AlertApiProvider(store, 'simulation-provider-fixture', 'https://alerts.example.com', h.http),
  new SimulationBroker(store, true), calendar, h.now);
const duplicate = await handleRequest(await signed(notification(), h.now()), engine, secrets, h.now());
await engine.recovery(); h.advance(); await engine.runDue();
const unauthorized = await handleRequest(new Request('https://simulation.invalid/control', { method: 'POST', body: '{"command":"pause"}' }), engine, secrets, h.now());
console.log(JSON.stringify({ simulationOnly: true, brokerNetworkCalls: 0, receiptHTTP: receipt.status,
  initialAllocations: before.intents.map(i => ({ index: i.alert.symbol, quantity: i.order.quantity, state: i.state })),
  restartDuplicate: await duplicate.json(), unauthorizedHTTP: unauthorized.status,
  result: await control(engine, { command: 'fills' }), readiness: (await control(engine, { command: 'diagnostics' })) }, null, 2));
store.close(); await rm(dir, { recursive: true, force: true });
