import { z } from 'zod';
import { startPrivateImport, type PrivateImportOptions } from './provider-import.js';

const credential = z.string().trim().min(16).max(4096).regex(/^[\x21-\x7e]+$/);
export type BrokerImport = 'tradier' | 'tastytrade';
export function parseBrokerImport(broker: BrokerImport, fields: URLSearchParams): Record<string, string> {
  if (broker === 'tradier') return { TRADIER_ACCESS_TOKEN: credential.parse(fields.get('accessToken')) };
  return { TASTYTRADE_CLIENT_SECRET: credential.parse(fields.get('clientSecret')),
    TASTYTRADE_REFRESH_TOKEN: credential.parse(fields.get('refreshToken')) };
}
export function brokerImportOptions(options: {
  broker: BrokerImport; save: (credentials: Record<string, string>) => Promise<void>; lifetimeMs?: number;
}): PrivateImportOptions<Record<string, string>> {
  return { ...options, parse: fields => parseBrokerImport(options.broker, fields),
    title: options.broker === 'tradier' ? 'Connect your Tradier account' : 'Connect your tastytrade account',
    introduction: options.broker === 'tradier'
      ? 'Paste your regular Tradier API Access token below. Keep it out of AI chats. Do not enter your brokerage password.'
      : 'Enter your personal OAuth client secret and refresh token below. Keep them out of AI chats. Do not enter your brokerage password.',
    success: 'Return to your setup agent. It will check the connection without placing orders and ask you to select your account. Trading remains off.',
    fields: options.broker === 'tradier'
      ? [{ name: 'accessToken', label: 'Tradier API access token', type: 'password', maxLength: 4096 }]
      : [{ name: 'clientSecret', label: 'OAuth client secret', type: 'password', maxLength: 4096 },
        { name: 'refreshToken', label: 'OAuth refresh token', type: 'password', maxLength: 4096 }],
  };
}
export function startBrokerImport(options: {
  broker: BrokerImport; save: (credentials: Record<string, string>) => Promise<void>; lifetimeMs?: number;
}) {
  return startPrivateImport(brokerImportOptions(options));
}
