import type Stripe from "stripe";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { liveProviders, stripe } from "@/lib/live-providers";
import { onDepositPaid } from "@/lib/engine";
import { env } from "@/lib/env";
import { errorResponse } from "@/lib/http";

// Connect webhook: events from shops' connected accounts. Verified by
// signature and processed once per event id.
export async function POST(request: Request) {
  try {
    const secret = env.required("STRIPE_WEBHOOK_SECRET");
    const body = await request.text();
    let event: Stripe.Event;
    try { event = stripe().webhooks.constructEvent(body, request.headers.get("stripe-signature") ?? "", secret); }
    catch { return new Response("Invalid signature", { status: 400 }); }
    const db = getDb();
    const fresh = await db.insert(t.processedWebhooks).values({ id: event.id, provider: "stripe" }).onConflictDoNothing().returning();
    if (!fresh.length) return Response.json({ received: true, duplicate: true });
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object;
      const bookingId = session.metadata?.bookingId;
      if (bookingId && session.payment_status === "paid") {
        const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
        await onDepositPaid(db, liveProviders(), { bookingId, checkoutId: session.id, paymentIntentId });
      }
    }
    return Response.json({ received: true });
  } catch (error) {
    return errorResponse(error);
  }
}
