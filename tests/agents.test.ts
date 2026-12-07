import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { testDb } from "@/db/test-db";
import * as t from "@/db/schema";
import type { Db } from "@/db/types";
import { createBooking, handleInbound, markNoShow, runDueJobs } from "@/lib/engine";
import { briefingText, ensureRecurringJobs, isoWeek, recall, rebookIntervalDays, remember } from "@/lib/agents";
import { templatePlan } from "@/lib/writing";
import { fakes, seed, MONDAY, THURSDAY_2PM, H, MIN } from "./helpers";

const DAY = 24 * H;

describe("shared memory", () => {
  let db: Db;
  beforeEach(async () => { db = await testDb(); });

  it("saves lasting preferences from replies once, and the briefing reads them", async () => {
    const { p } = fakes(MONDAY);
    const { shop, cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Alex Chen", phone: "4165550111", consent: true });
    await handleInbound(db, p, { from: "+14165550111", to: "+14165550100", body: "yes and I prefer Sam", providerId: "m1" });
    await handleInbound(db, p, { from: "+14165550111", to: "+14165550100", body: "I prefer sam", providerId: "m2" });
    const [c] = await db.select().from(t.customers);
    expect(await recall(db, shop.id, c.id)).toEqual(["Prefers Sam"]);
    await remember(db, shop.id, null, "Walk-ins welcome Saturdays", "owner");
    expect(await recall(db, shop.id, null)).toEqual(["Walk-ins welcome Saturdays"]);

    const text = await briefingText(db, shop, new Date("2026-12-10T13:00:00Z"));
    expect(text).toMatch(/Fade House today: 1 booked\./);
    expect(text).toMatch(/2:00\s?p.*Alex \(Haircut\) ✓ – Prefers Sam/);
  });
});

describe("rebook nudges", () => {
  it("learns each client's rhythm from their visits", () => {
    const d = (s: string) => new Date(s);
    expect(rebookIntervalDays([d("2026-10-01")], 28)).toBe(28);
    expect(rebookIntervalDays([d("2026-09-01"), d("2026-09-22"), d("2026-10-13"), d("2026-11-05")], 28)).toBe(21);
    expect(rebookIntervalDays([d("2026-01-01"), d("2026-12-01")], 28)).toBe(120); // capped
  });

  it("nudges after the visit at the usual interval, unless they already rebooked", async () => {
    const db = await testDb();
    const { p, sent, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Rita Regular", phone: "4165550140", consent: true });
    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() + 2 * H); await runDueJobs(db, p); // completed
    const [nudge] = await db.select().from(t.jobs).where(eq(t.jobs.kind, "rebook_nudge"));
    expect(nudge.runAt.toISOString()).toBe("2027-01-07T16:00:00.000Z"); // 28 days later, 11:00 Toronto
    advance(nudge.runAt.getTime() - p.now().getTime() + MIN); await runDueJobs(db, p);
    expect(sent.at(-1)!.body).toMatch(/hi Rita, it's been about 4 weeks\. Ready for your next haircut\? Book here: https:\/\/app.test\/book\/fade-house Reply STOP/);

    // A client who already rebooked isn't nudged.
    const db2 = await testDb(); const f2 = fakes(MONDAY); const s2 = await seed(db2);
    await createBooking(db2, f2.p, { shopSlug: "fade-house", serviceId: s2.cut.id, staffId: s2.sam.id, startsAt: THURSDAY_2PM, name: "Early Ed", phone: "4165550141", consent: true });
    f2.advance(THURSDAY_2PM.getTime() - MONDAY.getTime() + 2 * H); await runDueJobs(db2, f2.p);
    await createBooking(db2, f2.p, { shopSlug: "fade-house", serviceId: s2.cut.id, staffId: s2.sam.id, startsAt: new Date("2026-12-24T16:00:00Z"), name: "Early Ed", phone: "4165550141", consent: true });
    const [n2] = await db2.select().from(t.jobs).where(eq(t.jobs.kind, "rebook_nudge"));
    f2.advance(n2.runAt.getTime() - f2.p.now().getTime() + MIN);
    const results = await runDueJobs(db2, f2.p);
    expect(results.find(r => r.kind === "rebook_nudge")!.result).toBe("skipped");
  });
});

describe("operations and marketing", () => {
  it("follows up the day after a no-show", async () => {
    const db = await testDb();
    const { p, sent, advance } = fakes(MONDAY);
    const { cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Nora Noshow", phone: "4165550142", consent: true });
    advance(THURSDAY_2PM.getTime() - MONDAY.getTime() + 20 * MIN);
    const [b] = await db.select().from(t.bookings);
    expect(await markNoShow(db, p, b.staffToken)).toBe("marked");
    advance(DAY); await runDueJobs(db, p);
    expect(sent.some(s => s.to === "+14165550142" && /sorry we missed you yesterday, Nora/.test(s.body))).toBe(true);
  });

  it("schedules one briefing per day and one draft batch per week, then sends them", async () => {
    const db = await testDb();
    const { p, sent, advance } = fakes(new Date("2026-12-10T10:00:00Z")); // Thu 05:00 Toronto
    const { shop, cut, sam } = await seed(db);
    await createBooking(db, p, { shopSlug: "fade-house", serviceId: cut.id, staffId: sam.id, startsAt: THURSDAY_2PM, name: "Brief Bea", phone: "4165550143", consent: true });
    await ensureRecurringJobs(db, p.now()); await ensureRecurringJobs(db, p.now());
    const recurring = await db.select().from(t.jobs).where(and(eq(t.jobs.shopId, shop.id)));
    expect(recurring.filter(j => j.kind === "briefing").map(j => j.runAt.toISOString())).toEqual(["2026-12-10T13:00:00.000Z"]);
    expect(recurring.filter(j => j.kind === "marketing_draft").map(j => j.runAt.toISOString())).toEqual(["2026-12-14T14:30:00.000Z"]);

    advance(3 * H + MIN); await runDueJobs(db, p);
    expect(sent.at(-1)).toMatchObject({ to: "+14165550101" });
    expect(sent.at(-1)!.body).toMatch(/Fade House today: 1 booked, 1 not confirmed yet\./);

    advance(4 * DAY + 2 * H); await runDueJobs(db, p);
    const posts = await db.select().from(t.posts);
    expect(posts).toHaveLength(3);
    expect(posts.every(x => x.status === "draft" && x.batch === "2026-W51")).toBe(true);
    expect(sent.at(-1)!.body).toMatch(/3 post ideas for this week are ready to review/);
    expect(isoWeek(new Date("2027-01-01T12:00:00Z"), "America/Toronto")).toBe("2026-W53");
  });

  it("gives every lead a plan even without AI, tailored to their answers", () => {
    const barber = templatePlan({ businessName: "Fade House", businessType: "Barbershop or salon", answers: { pains: ["No-shows and late cancellations"] } });
    expect(barber.headline).toBe("Fewer no-shows at Fade House");
    expect(barber.agents.map(a => a.name)).toEqual(["Scheduling", "Operations", "Marketing"]);
    const law = templatePlan({ businessName: "Lee Law", businessType: "Law firm", answers: { pains: ["Too much admin"] } });
    expect(law.agents.map(a => a.name)).toEqual(["Scheduling", "Operations"]);
    expect(law.agents[0].does.join(" ")).toMatch(/intake/);
  });
});

import { createLead } from "@/lib/leads";
describe("free plan funnel", () => {
  const answers = { businessName: "Fade House", businessType: "Barbershop or salon" as const, contactName: "Sam", email: "Sam@Example.com", phone: "",
    appointmentsPerWeek: "50–100" as const, noShowsPerMonth: "More than 10" as const, bookingTool: "", pains: ["No-shows and late cancellations" as const], idealDay: "", contactConsent: true as const };

  it("uses the AI plan when valid, falls back to the template otherwise, and limits repeats", async () => {
    const db = await testDb();
    const { p } = fakes(MONDAY);
    const ai = await createLead(db, { ...p, writer: { ...p.writer, plan: async () => ({ headline: "Fill every chair", summary: "x", agents: [{ name: "Scheduling", does: ["a"], outcome: "b" }], roadmap: { month3: "a", month6: "b", month9: "c" }, firstWeek: ["go"] }) } }, answers);
    expect(ai).toMatchObject({ planSource: "ai", email: "sam@example.com" });
    const broken = await createLead(db, { ...p, writer: { ...p.writer, plan: async () => ({ nonsense: true }) as never } }, answers);
    expect(broken.planSource).toBe("template");
    expect((broken.plan as { headline: string }).headline).toBe("Fewer no-shows at Fade House");
    await createLead(db, p, answers);
    await expect(createLead(db, p, answers)).rejects.toThrow(/already requested/);
  });
});
