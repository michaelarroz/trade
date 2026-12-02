import { pair, construct, timing } from './infolytics.js';
import { infolyticsSettingsSchema, infolyticsExecutionModes } from './infolytics-settings.js';
import { infolyticsSetup } from './infolytics-setup.js';

/** Add only tested adapters here, with their own settings schema and execution policy. */
export const strategyRegistry = {
  'infolytics-overnight-v1': {
    label: 'Infolytics regular overnight SPX/RUT', provider: 'infolytics',
    namespace: 'infolytics:infolytics-overnight-v1', settingsSchema: infolyticsSettingsSchema,
    executionModes: infolyticsExecutionModes, setup: infolyticsSetup, pair, construct, timing,
  },
} as const;
