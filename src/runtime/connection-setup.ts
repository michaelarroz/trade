import { brokerImportOptions, type BrokerImport } from './broker-import.js';
import { parseProviderImport, startPrivateImport } from './provider-import.js';

export function startConnectionSetup(options: {
  broker: BrokerImport; advanceToken: string;
  saveBroker: (credentials: Record<string, string>) => Promise<void>;
  saveProvider: (connection: { origin: string; key: string }) => Promise<void>;
  onStepSaved: (step: 'broker' | 'provider') => Promise<void>;
}) {
  return startPrivateImport<Record<string, string>>({
    ...brokerImportOptions({ broker: options.broker, save: options.saveBroker }),
    step: 'broker', advanceToken: options.advanceToken, onStepSaved: options.onStepSaved,
    next: {
      step: 'provider', title: 'Connect your alert feed',
      introduction: 'Your agent has opened the next step. Paste the complete private connection block from your alert provider below. Keep it out of AI chats.',
      success: 'Connections saved privately. Continue with your agent. Trading remains off.',
      fields: [{ name: 'connection', label: 'Private connection block', type: 'textarea', maxLength: 16384 }],
      parse: fields => parseProviderImport(fields.get('connection') ?? ''),
      save: value => options.saveProvider({ origin: value.origin!, key: value.key! }),
    },
  });
}
