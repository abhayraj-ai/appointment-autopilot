import { z } from "zod";
import { eq } from "drizzle-orm";
import { TZDate } from "@date-fns/tz";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { liveProviders } from "@/lib/live-providers";
import { joinWaitlist } from "@/lib/engine";
import { errorResponse } from "@/lib/http";

// Join the waitlist for one day (in the shop's timezone).
const input = z.object({
  shopSlug: z.string().min(1).max(80), serviceId: z.uuid().nullable(), staffId: z.uuid().nullable(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  name: z.string().trim().min(1).max(80), phone: z.string().min(7).max(25), consent: z.literal(true),
});

export async function POST(request: Request) {
  try {
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: { code: "INVALID", message: "Check the form and try again." } }, { status: 400 });
    const { date, ...rest } = parsed.data;
    const db = getDb();
    const [shop] = await db.select({ timezone: t.shops.timezone }).from(t.shops).where(eq(t.shops.slug, rest.shopSlug));
    if (!shop) return Response.json({ error: { code: "SHOP_NOT_FOUND", message: "This booking page doesn't exist." } }, { status: 404 });
    const [y, m, d] = date.split("-").map(Number);
    const windowStart = new TZDate(y, m - 1, d, 0, 0, 0, shop.timezone);
    const windowEnd = new TZDate(y, m - 1, d + 1, 0, 0, 0, shop.timezone);
    await joinWaitlist(db, liveProviders(), { ...rest, windowStart: new Date(windowStart.getTime()), windowEnd: new Date(windowEnd.getTime()) });
    return Response.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
