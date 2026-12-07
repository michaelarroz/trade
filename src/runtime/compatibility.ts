import { configSchema, requireThat } from '../model.js';
import { key } from '../storage.js';

/** Reject legacy identities rather than silently abandoning their durable trade guards. */
export function assertCompatibleLedger(entries: Map<string, unknown>): void {
  const schema = entries.get('storageSchema');
  requireThat(schema === undefined || schema === 2, 'LEGACY_LEDGER_REQUIRES_REVIEW');
  const config = entries.get('config');
  if (config !== undefined) requireThat(configSchema.safeParse(config).success, 'LEGACY_LEDGER_REQUIRES_REVIEW');
  for (const [name, value] of entries) {
    for (const kind of ['guard', 'source']) if (name.startsWith(`${kind}:`)) {
      requireThat(name.startsWith(`${key(kind, 'alert-api:overnight-condor-v1')}:`), 'LEGACY_LEDGER_REQUIRES_REVIEW');
    }
    if (name.startsWith('intent:')) {
      requireThat(configSchema.safeParse((value as { config?: unknown } | null)?.config).success, 'LEGACY_LEDGER_REQUIRES_REVIEW');
    }
  }
}
