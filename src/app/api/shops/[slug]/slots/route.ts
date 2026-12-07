import { and, eq, gt, inArray, lt } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { openSlots } from "@/lib/slots";
import { errorResponse } from "@/lib/http";

export async function GET(request: Request, ctx: RouteContext<"/api/shops/[slug]/slots">) {
  try {
    const { slug } = await ctx.params;
    const url = new URL(request.url);
    const date = url.searchParams.get("date") ?? "", serviceId = url.searchParams.get("serviceId") ?? "", staffId = url.searchParams.get("staffId") ?? "";
    const db = getDb();
    const [shop] = await db.select().from(t.shops).where(eq(t.shops.slug, slug));
    if (!shop) return Response.json({ error: { code: "SHOP_NOT_FOUND" } }, { status: 404 });
    const [service] = await db.select().from(t.services).where(and(eq(t.services.id, serviceId), eq(t.services.shopId, shop.id)));
    const [member] = await db.select().from(t.staff).where(and(eq(t.staff.id, staffId), eq(t.staff.shopId, shop.id)));
    if (!service || !member || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ slots: [] });
    const dayStart = new Date(`${date}T00:00:00Z`), from = new Date(dayStart.getTime() - 86_400_000), to = new Date(dayStart.getTime() + 2 * 86_400_000);
    const busy = await db.select({ startsAt: t.bookings.startsAt, endsAt: t.bookings.endsAt }).from(t.bookings).where(and(
      eq(t.bookings.staffId, member.id), inArray(t.bookings.status, ["pending_deposit", "booked", "confirmed"]), lt(t.bookings.startsAt, to), gt(t.bookings.endsAt, from)));
    const slots = openSlots({ date, timezone: shop.timezone, openHour: shop.openHour, closeHour: shop.closeHour, durationMinutes: service.durationMinutes, busy, now: new Date() });
    return Response.json({ slots: slots.map(s => s.toISOString()) }, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    return errorResponse(error);
  }
}
