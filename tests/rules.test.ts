import { describe, expect, it } from "vitest";
import { planJobs, isQuiet, outsideQuietHours, depositOutcome } from "@/lib/schedule";
import { keyword, decideAction, quickIntent } from "@/lib/replies";
import { normalizePhone } from "@/lib/phone";

const shop = { timezone: "America/Toronto", quietStartHour: 21, quietEndHour: 8, confirmDeadlineHours: 3, autoRelease: true, releaseGraceMinutes: 30, reviewDelayHours: 2 };
const at = (iso: string) => new Date(iso);
const H = 3_600_000;

describe("schedule", () => {
  it("plans confirm, reminder, ghost deadline, no-show check, completion and review", () => {
    // Thursday 14:00 Toronto (EST, UTC-5) appointment, booked a week ahead.
    const jobs = planJobs({ startsAt: at("2026-12-10T19:00:00Z"), endsAt: at("2026-12-10T19:45:00Z"), createdAt: at("2026-12-03T15:00:00Z"), hasDeposit: false }, shop);
    const byKind = Object.fromEntries(jobs.map(j => [j.kind, j.runAt.toISOString()]));
    expect(byKind).toEqual({
      confirm: "2026-12-09T19:00:00.000Z", reminder: "2026-12-10T17:00:00.000Z", confirm_deadline: "2026-12-10T16:00:00.000Z",
      noshow_check: "2026-12-10T19:15:00.000Z", auto_complete: "2026-12-10T20:45:00.000Z", review: "2026-12-10T21:45:00.000Z",
    });
  });

  it("doesn't send the reminder and the last-chance text together", () => {
    // 10:00 appointment: the 07:00 deadline moves to 08:00, next to the 08:00 reminder.
    const jobs = planJobs({ startsAt: at("2026-12-10T15:00:00Z"), endsAt: at("2026-12-10T15:45:00Z"), createdAt: at("2026-12-03T15:00:00Z"), hasDeposit: false }, shop);
    expect(jobs.map(j => j.kind)).toContain("confirm_deadline");
    expect(jobs.map(j => j.kind)).not.toContain("reminder");
  });

  it("never auto-releases a slot secured with a deposit", () => {
    const jobs = planJobs({ startsAt: at("2026-12-10T19:00:00Z"), endsAt: at("2026-12-10T19:45:00Z"), createdAt: at("2026-12-03T15:00:00Z"), hasDeposit: true }, shop);
    expect(jobs.map(j => j.kind)).not.toContain("confirm_deadline");
  });

  it("moves texts out of quiet hours, earlier when that still gives notice", () => {
    // 09:00 appointment → 24h confirm at 09:00 the day before is fine; the 2h
    // reminder at 07:00 is in quiet hours → 08:00 (still before the 08:15 limit).
    const jobs = planJobs({ startsAt: at("2026-12-10T14:00:00Z"), endsAt: at("2026-12-10T14:30:00Z"), createdAt: at("2026-12-01T15:00:00Z"), hasDeposit: true }, shop);
    expect(jobs.find(j => j.kind === "reminder")!.runAt.toISOString()).toBe("2026-12-10T13:00:00.000Z");
    expect(isQuiet(at("2026-12-10T03:00:00Z"), shop)).toBe(true);  // 22:00 local
    expect(isQuiet(at("2026-12-10T15:00:00Z"), shop)).toBe(false); // 10:00 local
    // A 06:00 send that must happen before 07:30 moves to the previous evening.
    expect(outsideQuietHours(at("2026-12-10T11:00:00Z"), at("2026-12-10T12:30:00Z"), shop)!.toISOString()).toBe("2026-12-10T01:55:00.000Z");
  });

  it("sends the confirmation right away for a booking made a few hours ahead, and skips what is too late", () => {
    const created = at("2026-12-10T15:00:00Z");
    const jobs = planJobs({ startsAt: new Date(created.getTime() + 5 * H), endsAt: new Date(created.getTime() + 5.5 * H), createdAt: created, hasDeposit: false }, shop);
    expect(jobs.find(j => j.kind === "confirm")!.runAt.getTime()).toBe(created.getTime() + 60_000);
    const soon = planJobs({ startsAt: new Date(created.getTime() + 2 * H), endsAt: new Date(created.getTime() + 2.5 * H), createdAt: created, hasDeposit: false }, shop);
    expect(soon.map(j => j.kind)).toEqual(["noshow_check", "auto_complete", "review"]);
  });

  it("deposit policy: refund early cancels, keep late cancels and no-shows", () => {
    const start = at("2026-12-10T19:00:00Z");
    expect(depositOutcome("cancelled", start, new Date(start.getTime() - 25 * H), 24)).toBe("refund");
    expect(depositOutcome("cancelled", start, new Date(start.getTime() - 23 * H), 24)).toBe("keep");
    expect(depositOutcome("no_show", start, start, 24)).toBe("keep");
    expect(depositOutcome("completed", start, start, 24)).toBe("apply");
    expect(depositOutcome("released", start, start, 24)).toBe("refund");
  });
});

describe("replies", () => {
  it("carrier keywords work without AI, including French", () => {
    expect(keyword("STOP")).toBe("stop");
    expect(keyword(" Arrêt ")).toBe("stop");
    expect(keyword("help")).toBe("help");
    expect(keyword("stop by later?")).toBeNull();
  });

  it("the AI only suggests; impossible actions go to the owner", () => {
    const noBooking = { hasUpcomingBooking: false, bookingStatus: null, hasOpenOffer: false };
    expect(decideAction({ intent: "cancel", minutesLate: null, summary: "" }, noBooking)).toEqual({ type: "forward" });
    expect(decideAction({ intent: "confirm", minutesLate: null, summary: "" }, { ...noBooking, hasOpenOffer: true })).toEqual({ type: "accept_offer" });
    const booked = { hasUpcomingBooking: true, bookingStatus: "booked", hasOpenOffer: false };
    expect(decideAction({ intent: "running_late", minutesLate: 10, summary: "" }, booked)).toEqual({ type: "late", minutes: 10 });
    expect(decideAction({ intent: "accept_offer", minutesLate: null, summary: "" }, booked)).toEqual({ type: "confirm" });
    expect(decideAction({ intent: "question", minutesLate: null, summary: "" }, booked)).toEqual({ type: "forward" });
    expect(quickIntent("Yes!")?.intent).toBe("confirm");
  });

  it("normalizes North American numbers", () => {
    expect(normalizePhone("(416) 555-0199")).toBe("+14165550199");
    expect(normalizePhone("+1 647 555 0123")).toBe("+16475550123");
    expect(normalizePhone("555-0199")).toBeNull();
    expect(normalizePhone("+44 20 7946 0958")).toBeNull();
  });
});

import { openSlots } from "@/lib/slots";
describe("slots", () => {
  it("lists open times inside hours, skipping busy and too-soon times, across DST", () => {
    const busy = [{ startsAt: new Date("2026-12-10T15:00:00Z"), endsAt: new Date("2026-12-10T15:45:00Z") }]; // 10:00–10:45 local
    const slots = openSlots({ date: "2026-12-10", timezone: "America/Toronto", openHour: 10, closeHour: 12, durationMinutes: 45, busy, now: new Date("2026-12-01T00:00:00Z") });
    expect(slots.map(s => s.toISOString())).toEqual(["2026-12-10T15:45:00.000Z", "2026-12-10T16:00:00.000Z", "2026-12-10T16:15:00.000Z"]);
    // Summer time (EDT, UTC-4): 10:00 local is 14:00Z.
    expect(openSlots({ date: "2026-07-02", timezone: "America/Toronto", openHour: 10, closeHour: 11, durationMinutes: 60, busy: [], now: new Date("2026-06-01T00:00:00Z") })[0].toISOString()).toBe("2026-07-02T14:00:00.000Z");
    expect(openSlots({ date: "bad", timezone: "America/Toronto", openHour: 10, closeHour: 11, durationMinutes: 30, busy: [], now: new Date() })).toEqual([]);
  });
});
