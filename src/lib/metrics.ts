// The numbers the owner pays for. Counted from bookings and the event log,
// so every figure can be traced to specific appointments.
import { and, eq, gte, lt, sql } from "drizzle-orm";
import * as t from "@/db/schema";
import type { Db } from "@/db/types";

export type Metrics = {
  appointments: number;
  noShows: number;
  baselineNoShows: number | null;
  cancellations: number;
  released: number;
  slotsRefilled: number;
  refilledRevenueCents: number;
  depositsKeptCents: number;
  confirmRate: number | null;
  reviewRequests: number;
  // Estimate: (baseline − actual no-shows) × average price, plus refilled
  // revenue and kept deposits. Shown labelled as an estimate.
  recoveredEstimateCents: number;
};

export async function shopMetrics(db: Db, shopId: string, from: Date, to: Date): Promise<Metrics> {
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.id, shopId));
  const rows = await db.select({
    status: t.bookings.status, source: t.bookings.source, price: t.bookings.priceCents, confirmed: t.bookings.confirmedAt,
    deposit: t.bookings.depositCents, depositStatus: t.bookings.depositStatus,
  }).from(t.bookings).where(and(eq(t.bookings.shopId, shopId), gte(t.bookings.startsAt, from), lt(t.bookings.startsAt, to)));
  const count = (f: (r: typeof rows[number]) => boolean) => rows.filter(f).length;
  const sum = (f: (r: typeof rows[number]) => boolean, v: (r: typeof rows[number]) => number) => rows.filter(f).reduce((a, r) => a + v(r), 0);
  const held = rows.filter(r => ["confirmed", "completed", "no_show", "booked"].includes(r.status));
  const [{ reviews }] = await db.select({ reviews: sql<number>`count(*)::int` }).from(t.events)
    .where(and(eq(t.events.shopId, shopId), eq(t.events.type, "review_requested"), gte(t.events.createdAt, from), lt(t.events.createdAt, to)));

  const noShows = count(r => r.status === "no_show");
  const refilled = rows.filter(r => r.source === "waitlist" && ["confirmed", "completed", "booked", "no_show"].includes(r.status));
  const avgPrice = held.length ? Math.round(sum(() => true, r => r.price) / Math.max(rows.length, 1)) : 0;
  const prevented = shop?.baselineNoShowsPerMonth != null ? Math.max(0, shop.baselineNoShowsPerMonth - noShows) : 0;
  const depositsKept = sum(r => r.depositStatus === "kept", r => r.deposit);
  const refilledRevenue = refilled.reduce((a, r) => a + r.price, 0);
  return {
    appointments: held.length,
    noShows,
    baselineNoShows: shop?.baselineNoShowsPerMonth ?? null,
    cancellations: count(r => r.status === "cancelled"),
    released: count(r => r.status === "released"),
    slotsRefilled: refilled.length,
    refilledRevenueCents: refilledRevenue,
    depositsKeptCents: depositsKept,
    confirmRate: held.length ? held.filter(r => r.confirmed).length / held.length : null,
    reviewRequests: reviews,
    recoveredEstimateCents: prevented * avgPrice + refilledRevenue + depositsKept,
  };
}
