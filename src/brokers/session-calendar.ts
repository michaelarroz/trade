import { type Calendar, dateSchema, requireThat, Blocked } from '../model.js';
import type { Store } from '../storage.js';
import { type Fetcher, readBounded, runtimeFetch } from '../providers/alert-api.js';
import { easternDate } from '../strategies/overnight.js';
import { easternTime } from './calendar.js';

export const CBOE_HOLIDAYS_URL = 'https://www.cboe.com/us/options/holidays/csv/';
export interface HolidaySchedule { holidays: string[]; earlyCloses: string[]; years: number[]; }
function csvFields(line: string): string[] {
  const fields: string[] = []; let value = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else { requireThat(quoted || value === '', 'CBOE_CALENDAR_FORMAT'); quoted = !quoted; }
    } else if (c === ',' && !quoted) { fields.push(value); value = ''; }
    else value += c;
  }
  requireThat(!quoted, 'CBOE_CALENDAR_FORMAT'); fields.push(value); return fields;
}
export function parseCboeHolidays(csv: string): HolidaySchedule {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim() && !l.startsWith('#'));
  requireThat(lines.shift() === 'Holiday Name,Date,Regular Trading Hours,Global Trading Hours', 'CBOE_CALENDAR_FORMAT');
  requireThat(lines.length > 0 && lines.length <= 200, 'CBOE_CALENDAR_FORMAT');
  const holidays: string[] = [], earlyCloses: string[] = [], seen = new Set<string>();
  for (const line of lines) {
    const row = csvFields(line); requireThat(row.length === 4 && !!row[0], 'CBOE_CALENDAR_FORMAT');
    const date = dateSchema.parse(row[1]); requireThat(!seen.has(date), 'CBOE_CALENDAR_DUPLICATE'); seen.add(date);
    requireThat(row[2] === 'None' || row[2] === '09:30:00 - 13:00:00', 'CBOE_CALENDAR_HOURS_UNSUPPORTED');
    (row[2] === 'None' ? holidays : earlyCloses).push(date);
  }
  const years = [...new Set([...seen].map(d => Number(d.slice(0, 4))))];
  // A truncated export must not silently treat omitted holidays as ordinary days.
  requireThat(years.every(y => holidays.filter(d => d.startsWith(`${y}-`)).length >= 9), 'CBOE_CALENDAR_INCOMPLETE');
  return { holidays: holidays.sort(), earlyCloses: earlyCloses.sort(), years: years.sort() };
}
function nextDate(date: string) { return new Date(Date.parse(date + 'T12:00:00Z') + 86400000).toISOString().slice(0, 10); }
function openDay(date: string, c: HolidaySchedule): boolean {
  requireThat(c.years.includes(Number(date.slice(0, 4))), 'CALENDAR_YEAR_UNSUPPORTED');
  const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
  return weekday !== 0 && weekday !== 6 && !c.holidays.includes(date);
}
export function verifySessions(calendar: Calendar, official: HolidaySchedule, now: number): Calendar {
  requireThat(!calendar.simulationOnly, 'LIVE_CALENDAR_UNAVAILABLE');
  const date = easternDate(now); const year = Number(date.slice(0, 4));
  requireThat(official.years.includes(year), 'CALENDAR_YEAR_UNSUPPORTED');
  const horizon = new Date(Date.parse(date + 'T12:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
  const sessions = calendar.sessions.filter(s => s.date >= date && s.date <= horizon);
  const years = new Set([year, ...sessions.flatMap(s => [Number(s.date.slice(0, 4)), Number(s.next.slice(0, 4))])]);
  requireThat([...years].every(y => official.years.includes(y)), 'CALENDAR_YEAR_UNSUPPORTED');
  const today = calendar.sessions.find(s => s.date === date);
  requireThat(Boolean(today) === openDay(date, official), 'BROKER_CALENDAR_CONFLICT');
  requireThat(today, 'MARKET_CLOSED');
  for (const s of sessions) {
    requireThat(openDay(s.date, official), 'BROKER_CALENDAR_CONFLICT');
    const close = official.earlyCloses.includes(s.date) ? '13:00' : '16:00';
    requireThat(Date.parse(s.close) === easternTime(s.date, close), 'BROKER_CALENDAR_CONFLICT');
    let next = nextDate(s.date), count = 0;
    while (!openDay(next, official) && count++ < 10) next = nextDate(next);
    requireThat(count < 10 && s.next === next, 'BROKER_NEXT_SESSION_CONFLICT');
  }
  return { simulationOnly: false, sessions: sessions.map(s => ({ ...s,
    // The published early-close cash schedule does not prove a post-close RTH extension.
    entrySessionEndsAt: new Date(Date.parse(s.close) + (official.earlyCloses.includes(s.date) ? 0 : 15 * 60000)).toISOString() })) };
}
export class SessionCalendarVerifier {
  constructor(private store: Store, private http: Fetcher = runtimeFetch) {}
  async verify(calendar: Calendar, now: number): Promise<Calendar> {
    const cached = await this.store.atomic(tx => tx.get<{ at: number; schedule: HolidaySchedule }>('cboeCalendar'));
    let schedule: HolidaySchedule;
    if (cached && cached.at <= now && now - cached.at < 6 * 3600000 && easternDate(cached.at) === easternDate(now)) schedule = cached.schedule;
    else {
      let response: Response;
      try { response = await this.http(CBOE_HOLIDAYS_URL, { redirect: 'manual', headers: { Accept: 'text/csv' }, signal: AbortSignal.timeout(10000) }); }
      catch { throw new Blocked('CBOE_CALENDAR_UNAVAILABLE'); }
      requireThat(response.status === 200, 'CBOE_CALENDAR_UNAVAILABLE');
      schedule = parseCboeHolidays(await readBounded(response, 65536));
      await this.store.atomic(tx => tx.put('cboeCalendar', { at: now, schedule }));
    }
    return verifySessions(calendar, schedule, now);
  }
}
