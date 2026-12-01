import { z } from 'zod';
import { writeFile } from 'node:fs/promises';
import { configSchema, defaultConfig } from '../src/model.js';
const schema = z.toJSONSchema(configSchema);
await writeFile('config.schema.json', JSON.stringify({ ...schema,
  title: 'Universal Trade Agent configuration v1',
  description: 'Infolytics strategySettings only. Cross-field timing/pricing rules are additionally enforced at runtime.',
  allOf: [{ if: { properties: { broker: { const: 'tradier' } } }, then: { properties: { strategySettings: {
    properties: { pricing: { properties: { kind: { enum: ['UNSET', 'MARKET'] } } } },
  } } }, else: { properties: { strategySettings: { properties: { pricing: { properties: { kind: { enum: ['UNSET', 'LADDER'] } } } } } } } }],
}, null, 2) + '\n');
await writeFile('config.example.json', JSON.stringify(defaultConfig, null, 2) + '\n');
