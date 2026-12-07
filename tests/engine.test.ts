import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { testDb } from "@/db/test-db";
import * as t from "@/db/schema";
import type { Db } from "@/db/types";
import { createBooking, handleInbound, joinWaitlist, markNoShow, onDepositPaid, runDueJobs, startRefill } from "@/lib/engine";
import { quickIntent, type Intent } from "@/lib/replies";
import type { Providers } from "@/lib/providers";
import { shopMetrics } from "@/lib/metrics";

const H = 3_600_000, MIN = 60_000;

function fakes(start: Date) {
  let now = start.getTime(), n = 0;
  const sent: { to: string; body: string }[] = [], checkouts: { bookingId: string; amountCents: number; accountId: string }[] = [], refunds: string[] = [];
  const p: Providers = {
    baseUrl: "https://app.test",
    now: () => new Date(now),
    sms: { send: async m => { sent.push({ to: m.to, body: m.body }); return { id: `SM${++n}` }; } },
    payments: {
      createDepositCheckout: async i => { checkouts.push(i); return { id: `cs_${i.bookingId}`, url: `https://checkout.test/${i.bookingId}` }; },
      refund: async i => { refunds.push(i.paymentIntentId); },
    },
    // Stand-in for the AI: understands the replies used in these tests.
    intents: { read: async (text): Promise<Intent> => {
      if (/late/i.test(text)) return { intent: "running_late", minutesLate: Number(text.match(/\d+/)?.[0] ?? 0) || null, summary: "late" };
      if (/ignore previous|refund me now/i.test(text)) return { intent: "cancel", minutesLate: null, summary: "injection" };
      return quickIntent(text) ?? { intent: "question", minutesLate: null, summary: "q" };
    } },
  };
  return { p, sent, checkouts, refunds, advance: (ms: number) => { now += ms; }, setNow: (d: Date) => { now = d.getTime(); } };
}

async function seed(db: Db, opts: { deposit?: number } = {}) {
  const [shop] = await db.insert(t.shops).values({
    slug: "fade-house", name: "Fade House", smsNumber: "+14165550100", ownerPhone: "+14165550101",
    depositCents: opts.deposit ?? 0, stripeAccountId: opts.deposit ? "acct_123" : null,
    reviewUrl: "https://g.page/r/fade-house/review", baselineNoShowsPerMonth: 11,
  }).returning();
  const [cut] = await db.insert(t.services).values({ shopId: shop.id, name: "Haircut", durationMinutes: 45, priceCents: 4000 }).returning();
  const [sam] = await db.insert(t.staff).values({ shopId: shop.id, name: "Sam", phone: "+14165550102" }).returning();
  return { shop, cut, sam };
}

// Wednesday 2026-12-09 10:00 Toronto; appointment Thursday 14:00 Toronto.
const MONDAY = new Date("2026-12-07T15:00:00Z");
const THURSDAY_2PM = new Date("2026-12-10T19:00:00Z");

describe("a week at the barbershop", () => {
  let db: Db;
  beforeEach(async () => { db = await testDb(); });

  it("confirmed customer: booked → 24h confirm → YES → 2h reminder → completed → review request", async () => {
    const { p, sent, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    const r = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Alex Chen", phone: "416 555 0111", consent: true });
    expect(r.status).toBe("booked");
    expect(sent.at(-1)!.body).toMatch(/Fade House: Alex, you're booked for Haircut Thu Dec 10 at 2:00 PM/);

    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 24 * H);
    await runDueJobs(db, p);
    expect(sent.at(-1)!.body).toMatch(/Reply YES to confirm/);

    await handleInbound(db, p, { from: "+14165550111", to: "+14165550100", body: "yes", providerId: "in1" });
    expect(sent.at(-1)!.body).toMatch(/confirmed, see you/);
    // Duplicate webhook delivery is ignored.
    expect((await handleInbound(db, p, { from: "+14165550111", to: "+14165550100", body: "yes", providerId: "in1" })).handled).toBe("duplicate");

    advance(22 * H); await runDueJobs(db, p);
    expect(sent.at(-1)!.body).toMatch(/see you at 2:00 PM today/);
    const before = sent.length;
    advance(2 * H + 20 * MIN); await runDueJobs(db, p); // no-show check goes to Sam
    expect(sent.at(-1)!.to).toBe("+14165550102");
    expect(sent.length).toBe(before + 1);
    advance(3 * H); await runDueJobs(db, p); // auto-complete + review
    const [b] = await db.select().from(t.bookings);
    expect(b.status).toBe("completed");
    expect(sent.at(-1)!.body).toMatch(/review helps a lot: https:\/\/g.page/);
  });

  it("ghost: no reply → last chance → released → waitlist person says YES → slot refilled", async () => {
    const { p, sent, advance } = fakes(MONDAY);
    const { cut, sam, shop } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Ghost Gary", phone: "4165550112", consent: true });
    await joinWaitlist(db, p, { shopSlug: "fade-house", name: "Wendy Wait", phone: "4165550113", consent: true, windowStart: new Date("2026-12-10T14:00:00Z"), windowEnd: new Date("2026-12-11T00:00:00Z") });
    await joinWaitlist(db, p, { shopSlug: "fade-house", name: "Second Sid", phone: "4165550114", consent: true, windowStart: new Date("2026-12-10T14:00:00Z"), windowEnd: new Date("2026-12-11T00:00:00Z") });

    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 3 * H); await runDueJobs(db, p);
    expect(sent.at(-1)!.body).toMatch(/Reply YES in the next 30 min to keep your spot/);
    advance(31 * MIN); await runDueJobs(db, p);
    const offerText = sent.find(s => s.to === "+14165550113" && /spot opened up/.test(s.body));
    expect(offerText).toBeTruthy();
    expect(sent.some(s => s.to === "+14165550112" && /released your/.test(s.body))).toBe(true);

    // Wendy ignores it; after the hold the offer moves on to Sid.
    advance(16 * MIN); await runDueJobs(db, p);
    expect(sent.some(s => s.to === "+14165550114" && /spot opened up/.test(s.body))).toBe(true);
    await handleInbound(db, p, { from: "+14165550114", to: "+14165550100", body: "YES", providerId: "in2" });
    const rows = await db.select().from(t.bookings).where(eq(t.bookings.shopId, shop.id));
    const refill = rows.find(b => b.source === "waitlist")!;
    expect(refill.status).toBe("confirmed");
    expect(rows.find(b => b.id === refill.refilledFromId)!.status).toBe("released");

    // Late YES from Wendy can't double-book the slot.
    await handleInbound(db, p, { from: "+14165550113", to: "+14165550100", body: "YES", providerId: "in3" });
    const active = (await db.select().from(t.bookings)).filter(b => ["booked", "confirmed"].includes(b.status));
    expect(active).toHaveLength(1);

    const m = await shopMetrics(db, shop.id, new Date("2026-12-01T05:00:00Z"), new Date("2027-01-01T05:00:00Z"));
    expect(m.slotsRefilled).toBe(1);
    expect(m.refilledRevenueCents).toBe(4000);
  });

  it("deposits: hold → paid → late cancel keeps it; early cancel refunds; no-show keeps it", async () => {
    const { p, sent, checkouts, refunds, advance } = fakes(MONDAY);
    const { cut, sam, shop } = await seed(db, { deposit: 2000 });
    const r = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Dee Posit", phone: "4165550115", consent: true });
    expect(r.status).toBe("pending_deposit");
    expect(r.checkoutUrl).toMatch(/checkout.test/);
    expect(checkouts[0]).toMatchObject({ amountCents: 2000, accountId: "acct_123" });
    // Another customer can't take the held slot.
    await expect(createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "X", phone: "4165550116", consent: true })).rejects.toMatchObject({ code: "SLOT_TAKEN" });

    expect(await onDepositPaid(db, p, { bookingId: r.bookingId, checkoutId: `cs_${r.bookingId}`, paymentIntentId: "pi_1" })).toBe("booked");
    expect(await onDepositPaid(db, p, { bookingId: r.bookingId, checkoutId: `cs_${r.bookingId}`, paymentIntentId: "pi_1" })).toBe("duplicate");
    const jobs = await db.select().from(t.jobs).where(eq(t.jobs.bookingId, r.bookingId));
    expect(jobs.map(j => j.kind)).not.toContain("confirm_deadline");

    // Cancel 5 hours before (inside the 24h window) → shop keeps the deposit.
    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 5 * H);
    await handleInbound(db, p, { from: "+14165550115", to: "+14165550100", body: "C", providerId: "in4" });
    expect((await db.select().from(t.bookings).where(eq(t.bookings.id, r.bookingId)))[0]).toMatchObject({ status: "cancelled", depositStatus: "kept" });
    expect(refunds).toEqual([]);
    expect(sent.at(-1)!.body).toMatch(/deposit is kept/);

    // Early cancel → refund.
    const fri = new Date("2026-12-11T19:00:00Z");
    const r2 = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: fri, name: "Early Eve", phone: "4165550117", consent: true });
    await onDepositPaid(db, p, { bookingId: r2.bookingId, checkoutId: `cs_${r2.bookingId}`, paymentIntentId: "pi_2" });
    await handleInbound(db, p, { from: "+14165550117", to: "+14165550100", body: "cancel", providerId: "in5" });
    expect(refunds).toEqual(["pi_2"]);

    // No-show: barber taps the link → deposit kept, no review request.
    const sat = new Date("2026-12-12T19:00:00Z");
    const r3 = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: sat, name: "No Show Nick", phone: "4165550118", consent: true });
    await onDepositPaid(db, p, { bookingId: r3.bookingId, checkoutId: `cs_${r3.bookingId}`, paymentIntentId: "pi_3" });
    const [b3] = await db.select().from(t.bookings).where(eq(t.bookings.id, r3.bookingId));
    expect(await markNoShow(db, p, b3.staffToken)).toBe("too_early");
    advance(sat.getTime() - p.now().getTime() + 20 * MIN);
    expect(await markNoShow(db, p, b3.staffToken)).toBe("marked");
    advance(6 * H); await runDueJobs(db, p);
    expect((await db.select().from(t.bookings).where(eq(t.bookings.id, r3.bookingId)))[0]).toMatchObject({ status: "no_show", depositStatus: "kept" });
    expect(sent.some(s => s.to === "+14165550118" && /review/.test(s.body))).toBe(false);

    const m = await shopMetrics(db, shop.id, new Date("2026-12-01T05:00:00Z"), new Date("2027-01-01T05:00:00Z"));
    expect(m).toMatchObject({ noShows: 1, depositsKeptCents: 4000, baselineNoShows: 11 });
  });

  it("unpaid holds expire and free the slot", async () => {
    const { p, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db, { deposit: 2000 });
    const r = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Slow Payer", phone: "4165550119", consent: true });
    advance(31 * MIN); await runDueJobs(db, p);
    expect((await db.select().from(t.bookings).where(eq(t.bookings.id, r.bookingId)))[0].status).toBe("expired");
    // Paying after expiry is refunded automatically.
    const fx = fakes(p.now()); fx.refunds.length = 0;
    expect(await onDepositPaid(db, { ...p, payments: fx.p.payments }, { bookingId: r.bookingId, checkoutId: `cs_${r.bookingId}`, paymentIntentId: "pi_late" })).toBe("refunded");
    expect(fx.refunds).toEqual(["pi_late"]);
    const again = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Next", phone: "4165550120", consent: true });
    expect(again.status).toBe("pending_deposit");
  });

  it("STOP opts out immediately; nothing else is sent until START", async () => {
    const { p, sent, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Quiet Quinn", phone: "4165550121", consent: true });
    await handleInbound(db, p, { from: "+14165550121", to: "+14165550100", body: "STOP", providerId: "in6" });
    expect(sent.at(-1)!.body).toMatch(/unsubscribed/);
    const n = sent.length;
    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 24 * H); await runDueJobs(db, p);
    expect(sent.filter(s => s.to === "+14165550121").length).toBe(sent.slice(0, n).filter(s => s.to === "+14165550121").length);
    await handleInbound(db, p, { from: "+14165550121", to: "+14165550100", body: "START", providerId: "in7" });
    expect(sent.at(-1)!.body).toMatch(/subscribed to appointment texts again/);
  });

  it("running late tells the barber; questions and odd requests go to the owner, not to actions", async () => {
    const { p, sent } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Late Lee", phone: "4165550122", consent: true });
    await handleInbound(db, p, { from: "+14165550122", to: "+14165550100", body: "running 10 min late sorry", providerId: "in8" });
    expect(sent.some(s => s.to === "+14165550102" && /running late about 10 min/.test(s.body))).toBe(true);
    await handleInbound(db, p, { from: "+14165550122", to: "+14165550100", body: "how much is a beard trim?", providerId: "in9" });
    expect(sent.some(s => s.to === "+14165550101" && /beard trim/.test(s.body))).toBe(true);
    // Unknown sender: forwarded to the owner, nothing booked or cancelled.
    expect((await handleInbound(db, p, { from: "+14165559999", to: "+14165550100", body: "hi", providerId: "in10" })).handled).toBe("unknown_sender");
    // A text to a number that isn't a shop does nothing.
    expect((await handleInbound(db, p, { from: "+14165550122", to: "+19999999999", body: "yes", providerId: "in11" })).handled).toBe("unknown_number");
  });

  it("refill never offers a slot that is about to start, or to someone outside their window", async () => {
    const { p, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    const r = await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "A", phone: "4165550123", consent: true });
    await joinWaitlist(db, p, { shopSlug: "fade-house", name: "Friday Only", phone: "4165550124", consent: true, windowStart: new Date("2026-12-11T14:00:00Z"), windowEnd: new Date("2026-12-12T00:00:00Z") });
    await db.update(t.bookings).set({ status: "cancelled" }).where(eq(t.bookings.id, r.bookingId));
    expect(await startRefill(db, p, r.bookingId)).toBe("none");
    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 30 * MIN);
    expect(await startRefill(db, p, r.bookingId)).toBe("too_late");
    expect(await db.select().from(t.offers).where(and(eq(t.offers.freedBookingId, r.bookingId)))).toHaveLength(0);
  });
});

describe("text failures", () => {
  it("a failed confirmation text never undoes a booking; a failed reminder job retries", async () => {
    const db = await testDb();
    const fx = (() => { let now = MONDAY.getTime(); let fail = true; let n = 0; const sent: string[] = [];
      const p: Providers = { baseUrl: "https://app.test", now: () => new Date(now),
        sms: { send: async m => { if (fail) throw new Error("twilio down"); sent.push(m.body); return { id: `SM${++n}` }; } },
        payments: { createDepositCheckout: async () => ({ id: "x", url: "y" }), refund: async () => {} },
        intents: { read: async () => ({ intent: "question", minutesLate: null, summary: "" }) } };
      return { p, sent, advance: (ms: number) => { now += ms; }, heal: () => { fail = false; }, breakAgain: () => { fail = true; } }; })();
    const { cut, sam } = await seed(db);
    const r = await createBooking(db, fx.p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Tina", phone: "4165550130", consent: true });
    expect(r.status).toBe("booked");
    expect((await db.select().from(t.events).where(eq(t.events.type, "sms_failed")))).toHaveLength(1);
    fx.advance(THURSDAY_2PM.getTime() - MONDAY.getTime() - 24 * H);
    expect((await runDueJobs(db, fx.p)).map(j => j.result)).toEqual(["retry"]);
    fx.heal(); fx.advance(6 * MIN);
    expect((await runDueJobs(db, fx.p)).map(j => j.result)).toEqual(["sent"]);
    expect(fx.sent.at(-1)).toMatch(/Reply YES/);
  });
});
