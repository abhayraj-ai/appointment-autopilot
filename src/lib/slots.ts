// Open start times for one service, staff member and local day.
import { TZDate } from "@date-fns/tz";

export type Busy = { startsAt: Date; endsAt: Date };

export function openSlots(input: {
  date: string; // YYYY-MM-DD in the shop's timezone
  timezone: string; openHour: number; closeHour: number;
  durationMinutes: number; busy: Busy[]; now: Date; stepMinutes?: number; minLeadMinutes?: number;
}): Date[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.date);
  if (!m) return [];
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  const step = input.stepMinutes ?? 15, lead = (input.minLeadMinutes ?? 30) * 60_000, dur = input.durationMinutes * 60_000;
  const out: Date[] = [];
  for (let mins = input.openHour * 60; mins + input.durationMinutes <= input.closeHour * 60; mins += step) {
    const start = new TZDate(y, mo, d, Math.floor(mins / 60), mins % 60, 0, input.timezone);
    const s = start.getTime(), e = s + dur;
    if (s < input.now.getTime() + lead) continue;
    if (input.busy.some(b => b.startsAt.getTime() < e && b.endsAt.getTime() > s)) continue;
    out.push(new Date(s));
  }
  return out;
}
