import { z } from "zod";
import { getDb } from "@/db/client";
import { liveProviders } from "@/lib/live-providers";
import { createBooking } from "@/lib/engine";
import { errorResponse } from "@/lib/http";

const input = z.object({
  shopSlug: z.string().min(1).max(80), serviceId: z.uuid(), staffId: z.uuid(), startsAt: z.iso.datetime(),
  name: z.string().trim().min(1).max(80), phone: z.string().min(7).max(25), consent: z.literal(true),
});

export async function POST(request: Request) {
  try {
    const parsed = input.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: { code: "INVALID", message: "Check the form and try again." } }, { status: 400 });
    const p = liveProviders();
    const r = await createBooking(getDb(), p, { ...parsed.data, startsAt: new Date(parsed.data.startsAt) });
    return Response.json({ status: r.status, next: r.checkoutUrl ?? `${p.baseUrl}/b/${r.manageToken}` });
  } catch (error) {
    return errorResponse(error);
  }
}
