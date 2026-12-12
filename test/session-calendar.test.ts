import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCboeHolidays, verifySessions, SessionCalendarVerifier, CBOE_HOLIDAYS_URL } from '../src/brokers/session-calendar.js';
import { calendarFromSessions, easternTime } from '../src/brokers/calendar.js';
import { calendarCsvFixture as csv } from './calendar-fixture.js';
import { simulationConfig, alert } from './helpers.js';
import { timing } from '../src/strategies/overnight.js';
import { LocalStore } from '../src/runtime/local-store.js';
const official = parseCboeHolidays(csv);
const session = (date: string, close = '16:00') => ({ date, close: new Date(easternTime(date, close)).toISOString() });

test('calendar agrees across DST transitions, Friday/Monday closures and year boundaries', () => {
  for (const [date, next, utc] of [
    ['2026-03-06','2026-03-09','21:00'], ['2026-03-09','2026-03-10','20:00'],
    ['2026-10-30','2026-11-02','20:00'], ['2026-11-02','2026-11-03','21:00'],
    ['2026-01-16','2026-01-20','21:00'], ['2026-07-02','2026-07-06','20:00'],
    ['2026-12-31','2027-01-04','21:00'],
  ]) {
    const now = easternTime(date!, '15:00');
    const actual = verifySessions(calendarFromSessions([session(date!),session(next!)]),official,now);
    assert.equal(actual.sessions[0]!.next,next); assert.ok(actual.sessions[0]!.close.includes(utc!));
    assert.equal(Date.parse(actual.sessions[0]!.entrySessionEndsAt!) - Date.parse(actual.sessions[0]!.close),900000);
  }
});
test('early close clamps deadline to cash close and blocks an empty post-close window', () => {
  const now = easternTime('2026-12-24','12:55');
  const c = verifySessions(calendarFromSessions([session('2026-12-24','13:00'),session('2026-12-28')]),official,now);
  assert.equal(c.sessions[0]!.entrySessionEndsAt,c.sessions[0]!.close);
  const config = simulationConfig(); config.mode='LIVE'; config.strategySettings.timing={openMinutesAfterClose:0,entryMinutesAfterClose:15,cancelMinutesAfterClose:15};
  const a={...alert('SPX'),alertDate:'2026-12-24',expirationDate:'2026-12-28',expiresAt:'2026-12-28T21:00:00Z'};
  assert.throws(()=>timing(a,config,c,now),/NO_PERMITTED_ENTRY_WINDOW/);
  config.strategySettings.timing.openMinutesAfterClose=-10;
  const window=timing(a,config,c,now);assert.equal(window.entry,easternTime('2026-12-24','13:00'));assert.equal(window.cancel,window.entry);
});
test('closed days, unknown years, missing sessions and disagreements fail closed', () => {
  assert.throws(()=>verifySessions(calendarFromSessions([session('2026-12-28'),session('2026-12-29')]),official,easternTime('2026-12-25','12:00')),/MARKET_CLOSED/);
  assert.throws(()=>verifySessions(calendarFromSessions([session('2026-12-25'),session('2026-12-28')]),official,easternTime('2026-12-25','12:00')),/BROKER_CALENDAR_CONFLICT/);
  assert.throws(()=>verifySessions(calendarFromSessions([session('2026-12-24'),session('2026-12-28')]),official,easternTime('2026-12-24','12:00')),/BROKER_CALENDAR_CONFLICT/);
  assert.throws(()=>verifySessions(calendarFromSessions([session('2026-12-11'),session('2026-12-15')]),official,easternTime('2026-12-11','12:00')),/BROKER_NEXT_SESSION_CONFLICT/);
  assert.throws(()=>verifySessions(calendarFromSessions([session('2028-01-03'),session('2028-01-04')]),official,Date.parse('2028-01-03T17:00:00Z')),/CALENDAR_YEAR_UNSUPPORTED/);
});
test('calendar inputs reject truncation, duplicate dates, unsupported hours', () => {
  assert.throws(()=>parseCboeHolidays(csv.split('\n').slice(0,5).join('\n')),/CBOE_CALENDAR_INCOMPLETE/);
  assert.throws(()=>parseCboeHolidays(csv+'\nDuplicate,2026-12-25,None,None'),/CBOE_CALENDAR_DUPLICATE/);
  assert.throws(()=>parseCboeHolidays(csv.replace('09:30:00 - 13:00:00','09:30:00 - 14:00:00')),/CBOE_CALENDAR_HOURS_UNSUPPORTED/);
});
test('official fetch is credential-free, cached briefly and never falls back after expiration', async () => {
  const store=new LocalStore(':memory:');let calls=0,fail=false;
  const verifier=new SessionCalendarVerifier(store,async(input,init)=>{
    calls++;assert.equal(input,CBOE_HOLIDAYS_URL);assert.equal(init?.redirect,'manual');assert.equal(new Headers(init?.headers).has('authorization'),false);
    return new Response(fail?'unavailable':csv,{status:fail?503:200});
  });
  const c=calendarFromSessions([session('2026-12-11'),session('2026-12-14')]);const now=easternTime('2026-12-11','09:00');
  try{await verifier.verify(c,now);await verifier.verify(c,now+1000);assert.equal(calls,1);fail=true;
    await assert.rejects(verifier.verify(c,now+6*3600000),/CBOE_CALENDAR_UNAVAILABLE/);assert.equal(calls,2);
  }finally{store.close();}
});

test('setup calendar check works without alert API credentials or provider requests', async () => {
  const { createEngine } = await import('../src/runtime/engine.js');
  const store = new LocalStore(':memory:'); const requests: string[] = [];
  try {
    const engine = await createEngine(store, { CONTROL_TOKEN: 'synthetic-control-token-with-sufficient-length', TRADIER_ACCESS_TOKEN: 'synthetic-broker-token' }, async (input, init) => {
      const url = new URL(String(input)); requests.push(url.hostname);
      assert.ok(['www.cboe.com', 'api.tradier.com'].includes(url.hostname));
      if (url.hostname === 'www.cboe.com') { assert.equal(new Headers(init?.headers).has('authorization'), false); return new Response(csv); }
      assert.equal(url.pathname, '/v1/markets/calendar');
      return Response.json({ calendar: { days: { day: url.searchParams.get('month') === '12'
        ? ['2026-12-01','2026-12-02','2026-12-03'].map(date => ({ date, status: 'open', open: { end: '16:00' } })) : [] } } });
    }, () => easternTime('2026-12-01','16:01'));
    await engine.configure({ ...simulationConfig(), environment: 'production', accountId: 'SYNTHETIC1234', paused: true, liveEnabled: false }, 1);
    const result = await engine.checkCalendar();
    assert.equal(result.verified, true); assert.equal(result.ordersPlaced, 0);
    assert.deepEqual(requests, ['api.tradier.com','api.tradier.com','www.cboe.com']);
    assert.equal((await engine.snapshot()).intents.length, 0);
  } finally { store.close(); }
});
