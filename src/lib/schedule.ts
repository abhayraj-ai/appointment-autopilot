// When each automated step runs for a booking. Pure functions over times, so
// every rule is unit-tested without a database or a clock.
import { TZDate } from "@date-fns/tz";
import type { JobKind } from "@/db/schema";

export type ShopTiming = {
  timezone: string;
  quietStartHour: number; // no texts from this local hour…
  quietEndHour: number;   // …until this local hour
  confirmDeadlineHours: number;
  autoRelease: boolean;
  releaseGraceMinutes: number;
  reviewDelayHours: number;
};

export type PlannedJob = { kind: JobKind; runAt: Date };

const HOUR = 3_600_000, MIN = 60_000;

export function isQuiet(at: Date, shop: Pick<ShopTiming, "timezone" | "quietStartHour" | "quietEndHour">): boolean {
  const h = new TZDate(at, shop.timezone).getHours();
  const { quietStartHour: s, quietEndHour: e } = shop;
  return s > e ? h >= s || h < e : h >= s && h < e;
}

// Move a send time out of quiet hours. Prefer sending earlier (the evening
// before) so the customer still gets the full notice; fall back to the first
// allowed minute after quiet hours if that is still before `latest`.
export function outsideQuietHours(at: Date, latest: Date, shop: Pick<ShopTiming, "timezone" | "quietStartHour" | "quietEndHour">): Date | null {
  if (!isQuiet(at, shop)) return at;
  const local = new TZDate(at, shop.timezone);
  // Start of this quiet period (local quietStartHour, today or yesterday).
  const start = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), shop.quietStartHour, 0, 0, shop.timezone);
  if (start.getTime() > at.getTime()) start.setDate(start.getDate() - 1);
  const before = new Date(start.getTime() - 5 * MIN);
  // End of this quiet period.
  const end = new TZDate(local.getFullYear(), local.getMonth(), local.getDate(), shop.quietEndHour, 0, 0, shop.timezone);
  if (end.getTime() <= at.getTime()) end.setDate(end.getDate() + 1);
  const after = new Date(end.getTime());
  if (after.getTime() <= latest.getTime()) return after;
  return before;
}

export function planJobs(b: { startsAt: Date; endsAt: Date; createdAt: Date; hasDeposit: boolean }, shop: ShopTiming): PlannedJob[] {
  const jobs: PlannedJob[] = [];
  const start = b.startsAt.getTime(), now = b.createdAt.getTime();
  const lead = start - now;
  const push = (kind: JobKind, at: number, latest = start - 30 * MIN) => {
    const runAt = outsideQuietHours(new Date(at), new Date(latest), shop);
    if (runAt && runAt.getTime() > now) jobs.push({ kind, runAt });
  };

  // 24h confirmation; bookings made 3–24h ahead get it right away.
  if (lead > 24 * HOUR) push("confirm", start - 24 * HOUR);
  else if (lead > 3 * HOUR) jobs.push({ kind: "confirm", runAt: new Date(now + MIN) });

  // 2h reminder, unless the booking itself was made less than ~2.5h ahead.
  if (lead > 2.5 * HOUR) push("reminder", start - 2 * HOUR, start - 45 * MIN);

  // Ghost handling: no reply by the deadline → last-chance text, then release
  // the slot to the waitlist. Never for bookings secured with a deposit.
  const deadline = start - shop.confirmDeadlineHours * HOUR;
  if (shop.autoRelease && !b.hasDeposit && deadline > now + 30 * MIN) push("confirm_deadline", deadline, start - shop.releaseGraceMinutes * MIN - 15 * MIN);

  // If the last-chance text lands near the 2h reminder (quiet hours can push
  // them together), send only the last-chance text; it is also a reminder.
  const deadlineJob = jobs.find(j => j.kind === "confirm_deadline"), reminderJob = jobs.find(j => j.kind === "reminder");
  if (deadlineJob && reminderJob && Math.abs(deadlineJob.runAt.getTime() - reminderJob.runAt.getTime()) < 45 * MIN) jobs.splice(jobs.indexOf(reminderJob), 1);

  // 15 min after start: ask the barber, one tap, whether they showed.
  jobs.push({ kind: "noshow_check", runAt: new Date(start + 15 * MIN) });
  // If nobody marks a no-show, the visit counts as completed after it ends.
  jobs.push({ kind: "auto_complete", runAt: new Date(b.endsAt.getTime() + HOUR) });
  // Review request a little after the visit, moved out of quiet hours.
  const review = b.endsAt.getTime() + shop.reviewDelayHours * HOUR;
  const reviewAt = outsideQuietHours(new Date(review), new Date(review + 18 * HOUR), shop);
  if (reviewAt) jobs.push({ kind: "review", runAt: reviewAt });
  return jobs;
}

export type DepositOutcome = "refund" | "keep" | "apply";

// Cancel early enough → refund. Late cancel or no-show → shop keeps it.
// Completed visit → deposit counts toward the bill (no money moves).
export function depositOutcome(event: "cancelled" | "no_show" | "completed" | "released", startsAt: Date, at: Date, refundWindowHours: number): DepositOutcome {
  if (event === "completed") return "apply";
  if (event === "no_show") return "keep";
  if (event === "released") return "refund"; // the shop gave the slot away
  return startsAt.getTime() - at.getTime() >= refundWindowHours * HOUR ? "refund" : "keep";
}
