import { Blocked } from '../model.js';

export type RejectionReason = 'INSUFFICIENT_BUYING_POWER' | 'OTHER';
export class BrokerOrderRejected extends Blocked {
  constructor(readonly reason: RejectionReason) { super(reason === 'INSUFFICIENT_BUYING_POWER' ? 'BROKER_INSUFFICIENT_BUYING_POWER' : 'BROKER_ORDER_REJECTED'); }
}
// Only documented reason fields/codes are classified. Raw broker text never enters agent output.
export function rejectionReason(broker: 'tradier' | 'tastytrade', value: unknown): RejectionReason {
  const values: string[] = [];
  const visit = (v: unknown, depth = 0): void => {
    if (depth > 4) return;
    if (typeof v === 'string' && v.length <= 2048) values.push(v.trim().replace(/\.$/, ''));
    else if (Array.isArray(v)) v.slice(0, 20).forEach(x => visit(x, depth + 1));
    else if (v && typeof v === 'object') for (const k of ['code', 'error', 'errors', 'message']) visit((v as Record<string, unknown>)[k], depth + 1);
  };
  visit(value);
  const codes = broker === 'tradier' ? ['InitialMargin', 'TotalInitialMargin'] : ['margin_check_failed', 'margin_check_failed_with_flags'];
  const messages = broker === 'tradier' ? [
    'You do not have enough buying power to open this position (insufficient initial margin for this trade)',
    'You do not have enough buying power for this trade when combined with the total initial margin required across all legs/positions in the order',
  ] : ['Your account does not have sufficient buying power available for this order. Please deposit funds or reduce the order size to place this'];
  return values.some(v => codes.includes(v) || messages.includes(v)) ? 'INSUFFICIENT_BUYING_POWER' : 'OTHER';
}
