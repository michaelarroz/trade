import { z } from 'zod';
import { type Calendar, dateSchema, instant, requireThat } from '../model.js';
import { easternDate } from '../strategies/infolytics.js';
import { items, object, records } from './normalize.js';

export function easternTime(date: string, time: string): number {
  dateSchema.parse(date); requireThat(/^\d{2}:\d{2}$/.test(time), 'INVALID_SESSION_TIME');
  const noon = new Date(`${date}T17:00:00Z`);
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(noon);
  const hour = Number(parts.find(p => p.type === 'hour')!.value);
  const minute = Number(parts.find(p => p.type === 'minute')!.value);
  const [h, m] = time.split(':').map(Number);
  requireThat(h! < 24 && m! < 60, 'INVALID_SESSION_TIME');
  return noon.getTime() + ((h! - hour) * 60 + m! - minute) * 60000;
}
export function calendarFromSessions(sessions: { date: string; close: string }[]): Calendar {
  const sorted = sessions.sort((a, b) => a.date.localeCompare(b.date));
  requireThat(new Set(sorted.map(s => s.date)).size === sorted.length, 'DUPLICATE_CALENDAR_SESSION');
  for (const s of sorted) { dateSchema.parse(s.date); instant.parse(s.close); requireThat(easternDate(Date.parse(s.close)) === s.date, 'INVALID_CALENDAR'); }
  return { simulationOnly: false, sessions: sorted.slice(0, -1).map((s, n) => ({ ...s, next: sorted[n + 1]!.date })) };
}
export function tradierSessions(payload: unknown) {
  const days = records(object.parse(object.parse(object.parse(payload).calendar).days).day);
  return days.flatMap(d => {
    const date = dateSchema.parse(d.date); const status = z.enum(['open', 'closed']).parse(d.status);
    if (status === 'closed') return [];
    const close = z.string().parse(object.parse(d.open).end);
    return [{ date, close: new Date(easternTime(date, close)).toISOString() }];
  });
}
export function tastyCalendar(payload: unknown): Calendar {
  return calendarFromSessions(items(payload).map(r => {
    requireThat(r['instrument-collection'] === 'Equity', 'CALENDAR_MARKET_MISMATCH');
    const close = instant.parse(r['close-at']); return { date: easternDate(Date.parse(close)), close };
  }));
}
