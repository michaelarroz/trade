import { pair, construct, timing } from './overnight.js';
import { overnightSettingsSchema, overnightExecutionModes } from './overnight-settings.js';
import { overnightSetup } from './overnight-setup.js';

/** Add only tested adapters here, with their own settings schema and execution policy. */
export const strategyRegistry = {
  'overnight-condor-v1': {
    label: 'Overnight SPX/RUT credit spreads', provider: 'alert-api',
    namespace: 'alert-api:overnight-condor-v1', settingsSchema: overnightSettingsSchema,
    executionModes: overnightExecutionModes, setup: overnightSetup, pair, construct, timing,
  },
} as const;
