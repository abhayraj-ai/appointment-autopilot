// The agent team beyond scheduling. All of them read the same shared memory
// and reach people only through the consent-checked senders in send.ts.
//
//  - Memory: lasting client preferences from replies and owner notes.
//  - Rebook: "due for your next visit?" at each client's usual interval.
//  - Operations: morning briefing to the owner; follow-up after a no-show.
//  - Marketing: weekly post drafts for the owner to approve.
import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { TZDate } from "@date-fns/tz";
import * as t from "@/db/schema";
import type { Booking, Db, Shop } from "@/db/types";
import type { Providers } from "./providers";
import { log, textCustomer, textStaffOrOwner } from "./send";
import { OPT_OUT } from "./messages";
import { openSlots } from "./slots";

const DAY = 86_400_000;
const first = (name: string) => name.trim().split(/\s+/)[0] || "there";

// ---- shared memory -----------------------------------------------------------

export async function remember(db: Db, shopId: string, customerId: string | null, text: string, source: t.Memory["source"]) {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 160);
  if (!clean) return null;
  const existing = await db.select({ id: t.memories.id }).from(t.memories).where(and(
    eq(t.memories.shopId, shopId), customerId ? eq(t.memories.customerId, customerId) : isNull(t.memories.customerId),
    sql`lower(${t.memories.text}) = lower(${clean})`)).limit(1);
  if (existing.length) return existing[0].id;
  const [row] = await db.insert(t.memories).values({ shopId, customerId, text: clean, source }).returning();
  return row.id;
}

export async function recall(db: Db, shopId: string, customerId: string | null, limit = 5) {
  const rows = await db.select({ text: t.memories.text }).from(t.memories).where(and(
    eq(t.memories.shopId, shopId), customerId ? eq(t.memories.customerId, customerId) : isNull(t.memories.customerId),
  )).orderBy(desc(t.memories.createdAt)).limit(limit);
  return rows.map(r => r.text);
}

// ---- time helpers ------------------------------------------------------------

function localParts(at: Date, tz: string) {
  const d = new TZDate(at, tz);
  return { y: d.getFullYear(), m: d.getMonth(), d: d.getDate(), h: d.getHours(), dow: d.getDay() };
}
const localTime = (y: number, m: number, d: number, hour: number, minute: number, tz: string) => new Date(new TZDate(y, m, d, hour, minute, 0, tz).getTime());
const ymd = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

export function isoWeek(at: Date, tz: string) {
  const { y, m, d } = localParts(at, tz);
  const date = new Date(Date.UTC(y, m, d));
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day + 3);
  const firstThursday = new Date(Date.UTC(date.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((date.getTime() - firstThursday.getTime()) / DAY - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${date.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

// ---- rebook nudges -------------------------------------------------------------

// Median gap between a client's visits; the shop default until there are two.
export function rebookIntervalDays(visits: Date[], fallback: number) {
  const sorted = [...visits].sort((a, b) => a.getTime() - b.getTime());
  const gaps = sorted.slice(1).map((v, i) => (v.getTime() - sorted[i].getTime()) / DAY).filter(g => g >= 3);
  if (!gaps.length) return fallback;
  gaps.sort((a, b) => a - b);
  const mid = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  return Math.min(120, Math.max(7, Math.round(median)));
}

export async function scheduleRebook(db: Db, booking: Booking, shop: Shop) {
  if (!shop.rebookEnabled) return null;
  const visits = await db.select({ startsAt: t.bookings.startsAt }).from(t.bookings)
    .where(and(eq(t.bookings.customerId, booking.customerId), eq(t.bookings.status, "completed")));
  const days = rebookIntervalDays(visits.map(v => v.startsAt), shop.rebookDefaultDays);
  const due = localParts(new Date(booking.startsAt.getTime() + days * DAY), shop.timezone);
  const runAt = localTime(due.y, due.m, due.d, 11, 0, shop.timezone);
  await db.insert(t.jobs).values({ shopId: shop.id, customerId: booking.customerId, bookingId: null, kind: "rebook_nudge", runAt,
    dedupeKey: `rebook:${booking.id}` }).onConflictDoNothing();
  return { days, runAt };
}

export async function scheduleNoShowFollowup(db: Db, booking: Booking, shop: Shop) {
  const next = localParts(new Date(booking.startsAt.getTime() + DAY), shop.timezone);
  await db.insert(t.jobs).values({ shopId: shop.id, customerId: booking.customerId, kind: "noshow_followup",
    runAt: localTime(next.y, next.m, next.d, 11, 0, shop.timezone), dedupeKey: `noshow-followup:${booking.id}` }).onConflictDoNothing();
}

async function hasBookedSince(db: Db, customerId: string, since: Date) {
  const rows = await db.select({ id: t.bookings.id }).from(t.bookings).where(and(
    eq(t.bookings.customerId, customerId), gt(t.bookings.createdAt, since),
    inArray(t.bookings.status, ["pending_deposit", "booked", "confirmed", "completed"]))).limit(1);
  return rows.length > 0;
}

// ---- recurring jobs (briefing, marketing) ---------------------------------------

export async function ensureRecurringJobs(db: Db, now: Date) {
  const shops = await db.select().from(t.shops);
  for (const shop of shops) {
    const { y, m, d, h, dow } = localParts(now, shop.timezone);
    if (shop.briefingHour != null && shop.ownerPhone) {
      const today = localTime(y, m, d, shop.briefingHour, 0, shop.timezone);
      const at = h < shop.briefingHour ? today : localTime(y, m, d + 1, shop.briefingHour, 0, shop.timezone);
      const p = localParts(at, shop.timezone);
      await db.insert(t.jobs).values({ shopId: shop.id, kind: "briefing", runAt: at, dedupeKey: `briefing:${shop.id}:${ymd(p.y, p.m, p.d)}` }).onConflictDoNothing();
    }
    if (shop.marketingEnabled && shop.ownerPhone) {
      // Mondays at 09:30 local.
      const daysToMonday = (8 - dow) % 7;
      let at = localTime(y, m, d + daysToMonday, 9, 30, shop.timezone);
      if (at.getTime() <= now.getTime()) at = localTime(y, m, d + daysToMonday + 7, 9, 30, shop.timezone);
      await db.insert(t.jobs).values({ shopId: shop.id, kind: "marketing_draft", runAt: at, dedupeKey: `marketing:${shop.id}:${isoWeek(at, shop.timezone)}` }).onConflictDoNothing();
    }
  }
}

// ---- operations: morning briefing --------------------------------------------------

export async function briefingText(db: Db, shop: Shop, now: Date) {
  const { y, m, d } = localParts(now, shop.timezone);
  const dayStart = localTime(y, m, d, 0, 0, shop.timezone), dayEnd = localTime(y, m, d + 1, 0, 0, shop.timezone), yStart = localTime(y, m, d - 1, 0, 0, shop.timezone);
  const today = await db.select().from(t.bookings)
    .innerJoin(t.customers, eq(t.bookings.customerId, t.customers.id)).innerJoin(t.services, eq(t.bookings.serviceId, t.services.id))
    .where(and(eq(t.bookings.shopId, shop.id), inArray(t.bookings.status, ["booked", "confirmed", "pending_deposit"]), gte(t.bookings.startsAt, dayStart), lt(t.bookings.startsAt, dayEnd)))
    .orderBy(asc(t.bookings.startsAt));
  const [{ noShows }] = await db.select({ noShows: sql<number>`count(*)::int` }).from(t.bookings)
    .where(and(eq(t.bookings.shopId, shop.id), eq(t.bookings.status, "no_show"), gte(t.bookings.startsAt, yStart), lt(t.bookings.startsAt, dayStart)));
  const [{ waiting }] = await db.select({ waiting: sql<number>`count(*)::int` }).from(t.waitlist).where(and(eq(t.waitlist.shopId, shop.id), eq(t.waitlist.status, "waiting")));
  if (!today.length && !noShows) return null;
  const time = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: shop.timezone, hour: "numeric", minute: "2-digit" }).format(at).replace(/\s?([ap])\.m\./i, "$1");
  const lines: string[] = [];
  for (const { bookings: b, customers: c, services: s } of today.slice(0, 12)) {
    const notes = await recall(db, shop.id, c.id, 1);
    lines.push(`${time(b.startsAt)} ${first(c.name)} (${s.name})${b.status === "confirmed" ? " ✓" : " ?"}${notes[0] ? ` – ${notes[0]}` : ""}`);
  }
  const unconfirmed = today.filter(r => r.bookings.status !== "confirmed").length;
  const head = `${shop.name} today: ${today.length} booked${unconfirmed ? `, ${unconfirmed} not confirmed yet` : ""}.`;
  const tail = [noShows ? `${noShows} no-show yesterday.` : "", waiting ? `${waiting} on the waitlist.` : ""].filter(Boolean).join(" ");
  return [head, ...lines, tail].filter(Boolean).join("\n").slice(0, 900);
}

// ---- marketing: weekly drafts --------------------------------------------------------

async function openSlotsThisWeek(db: Db, shop: Shop, now: Date) {
  const [service] = await db.select().from(t.services).where(and(eq(t.services.shopId, shop.id), eq(t.services.active, true))).orderBy(asc(t.services.durationMinutes)).limit(1);
  const staff = await db.select({ id: t.staff.id }).from(t.staff).where(and(eq(t.staff.shopId, shop.id), eq(t.staff.active, true)));
  if (!service || !staff.length) return 0;
  const busy = await db.select({ staffId: t.bookings.staffId, startsAt: t.bookings.startsAt, endsAt: t.bookings.endsAt }).from(t.bookings).where(and(
    eq(t.bookings.shopId, shop.id), inArray(t.bookings.status, ["pending_deposit", "booked", "confirmed"]), gte(t.bookings.startsAt, now), lt(t.bookings.startsAt, new Date(now.getTime() + 7 * DAY))));
  let total = 0;
  for (let i = 0; i < 7; i++) {
    const p = localParts(new Date(now.getTime() + i * DAY), shop.timezone);
    for (const s of staff) total += openSlots({ date: ymd(p.y, p.m, p.d), timezone: shop.timezone, openHour: shop.openHour, closeHour: shop.closeHour,
      durationMinutes: service.durationMinutes, busy: busy.filter(b => b.staffId === s.id), now, stepMinutes: service.durationMinutes }).length;
  }
  return total;
}

export async function draftPosts(db: Db, p: Providers, shop: Shop, now: Date) {
  const batch = isoWeek(now, shop.timezone);
  const existing = await db.select({ id: t.posts.id }).from(t.posts).where(and(eq(t.posts.shopId, shop.id), eq(t.posts.batch, batch))).limit(1);
  if (existing.length) return 0;
  const services = await db.select({ name: t.services.name }).from(t.services).where(and(eq(t.services.shopId, shop.id), eq(t.services.active, true)));
  const drafts = await p.writer.draftPosts({
    shop: shop.name, services: services.map(s => s.name), voice: shop.brandVoice, facts: await recall(db, shop.id, null, 8),
    openSlotsThisWeek: await openSlotsThisWeek(db, shop, now), bookingLink: `${p.baseUrl}/book/${shop.slug}`,
  });
  const clean = drafts.map(d => d.trim().slice(0, 2200)).filter(Boolean).slice(0, 3);
  if (!clean.length) return 0;
  await db.insert(t.posts).values(clean.map(body => ({ shopId: shop.id, body, batch })));
  await log(db, shop.id, "posts_drafted", null, { count: clean.length, batch });
  return clean.length;
}

// ---- job runner hook -------------------------------------------------------------------

export async function runAgentJob(db: Db, p: Providers, job: typeof t.jobs.$inferSelect): Promise<string> {
  const now = p.now();
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.id, job.shopId));
  if (!shop) return "skipped";
  switch (job.kind) {
    case "briefing": {
      const text = await briefingText(db, shop, now);
      if (!text) return "skipped";
      return (await textStaffOrOwner(db, p, shop, shop.ownerPhone, text, "briefing", null)) ? "sent" : "skipped";
    }
    case "marketing_draft": {
      const count = await draftPosts(db, p, shop, now);
      if (!count) return "skipped";
      await textStaffOrOwner(db, p, shop, shop.ownerPhone, `${shop.name}: ${count} post ideas for this week are ready to review: ${p.baseUrl}/dashboard#posts`, "posts_ready", null);
      return "drafted";
    }
    case "rebook_nudge":
    case "noshow_followup": {
      const [customer] = job.customerId ? await db.select().from(t.customers).where(eq(t.customers.id, job.customerId)) : [];
      if (!customer || customer.optedOutAt) return "skipped";
      const [last] = await db.select().from(t.bookings).innerJoin(t.services, eq(t.bookings.serviceId, t.services.id)).innerJoin(t.staff, eq(t.bookings.staffId, t.staff.id))
        .where(eq(t.bookings.customerId, customer.id)).orderBy(desc(t.bookings.startsAt)).limit(1);
      if (!last) return "skipped";
      if (await hasBookedSince(db, customer.id, job.createdAt)) return "skipped";
      const link = `${p.baseUrl}/book/${shop.slug}`;
      if (job.kind === "noshow_followup") {
        await textCustomer(db, p, shop, customer, `${shop.name}: sorry we missed you yesterday, ${first(customer.name)}. Want to grab another time? ${link} ${OPT_OUT}`, "noshow_followup", last.bookings.id);
        return "sent";
      }
      const weeks = Math.max(1, Math.round((now.getTime() - last.bookings.startsAt.getTime()) / (7 * DAY)));
      const prefersStaff = (await recall(db, shop.id, customer.id, 5)).some(n => n.toLowerCase().includes(last.staff.name.toLowerCase()));
      await textCustomer(db, p, shop, customer,
        `${shop.name}: hi ${first(customer.name)}, it's been about ${weeks} week${weeks === 1 ? "" : "s"}. Ready for your next ${last.services.name.toLowerCase()}${prefersStaff ? ` with ${last.staff.name}` : ""}? Book here: ${link} ${OPT_OUT}`,
        "rebook_nudge", last.bookings.id);
      await log(db, shop.id, "rebook_nudged", last.bookings.id, { customerId: customer.id });
      return "sent";
    }
  }
  return "skipped";
}
