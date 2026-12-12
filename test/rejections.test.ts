import test from 'node:test';
import assert from 'node:assert/strict';
import { BrokerOrderRejected, rejectionReason } from '../src/brokers/rejections.js';
import { TradierConnection, TastytradeConnection } from '../src/brokers/connections.js';

test('only documented buying-power reasons are classified; raw private text is never forwarded', () => {
  assert.equal(rejectionReason('tradier', { error: ['InitialMargin'] }), 'INSUFFICIENT_BUYING_POWER');
  assert.equal(rejectionReason('tradier', 'TotalInitialMargin'), 'INSUFFICIENT_BUYING_POWER');
  assert.equal(rejectionReason('tastytrade', { errors: [{ code: 'margin_check_failed' }] }), 'INSUFFICIENT_BUYING_POWER');
  assert.equal(rejectionReason('tastytrade', 'margin_check_failed_with_flags'), 'INSUFFICIENT_BUYING_POWER');
  for (const broker of ['tradier', 'tastytrade'] as const) for (const value of [null, { account: 'InitialMargin' },
    'Not insufficient buying power', 'Secret account TEST1234: something failed', 'risk_check_failed', 'MaintenanceMargin'])
    assert.equal(rejectionReason(broker, value), 'OTHER');
});
test('Tradier classifies order rejection errors only on submission, never balance reads, previews or uncertain HTTP errors', async () => {
  for (const status of [200, 400, 401, 429, 503]) for (const kind of ['submit', 'preview', 'read']) {
    const connection = new TradierConnection('production', 'fixture-only', async () =>
      Response.json({ errors: { error: 'InitialMargin' } }, { status }));
    const form = kind === 'read' ? undefined : new URLSearchParams(kind === 'preview' ? { preview: 'true' } : {});
    await assert.rejects(connection.request(kind === 'read' ? '/accounts/TEST1234/balances' : '/accounts/TEST1234/orders', form), error => {
      assert.equal(error instanceof BrokerOrderRejected, kind === 'submit' && [200, 400].includes(status)); return true;
    });
  }
});
test('tastytrade classifies 422 preflight rejection of submitted orders; unknown responses stay uncertain', async () => {
  for (const status of [422, 401, 503]) for (const kind of ['submit', 'preview', 'replace']) {
    const connection = new TastytradeConnection('production', 'fixture-client', 'fixture-refresh', async input =>
      String(input).endsWith('/oauth/token') ? Response.json({ access_token: 'fixture-access', expires_in: 900 })
        : Response.json({ error: { code: 'preflight_check_failure', errors: [{ code: 'margin_check_failed', message: 'private-details' }] } }, { status }));
    await assert.rejects(connection.request('/accounts/TEST1234/orders' + (kind === 'preview' ? '/dry-run' : kind === 'replace' ? '/123' : ''), {}, false, kind === 'replace' ? 'PUT' : 'POST'), error => {
      assert.equal(error instanceof BrokerOrderRejected, status === 422 && kind !== 'preview');
      assert.ok(!String(error).includes('private-details')); return true;
    });
  }
});
