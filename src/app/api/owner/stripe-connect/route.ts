import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { stripe } from "@/lib/live-providers";
import { ownerUserId } from "@/lib/owner";
import { env } from "@/lib/env";
import { errorResponse } from "@/lib/http";

// Starts (or resumes) Stripe onboarding for the owner's shop. Deposits are
// then taken on the shop's own Stripe account.
export async function POST(request: Request) {
  try {
    const userId = await ownerUserId();
    if (!userId) return new Response("Sign in required", { status: 401 });
    const shopId = String((await request.formData()).get("shopId") ?? "");
    const db = getDb();
    const [shop] = await db.select().from(t.shops).where(and(eq(t.shops.id, shopId), eq(t.shops.ownerUserId, userId)));
    if (!shop) return new Response("Not found", { status: 404 });
    let accountId = shop.stripeAccountId;
    if (!accountId) {
      const account = await stripe().accounts.create({
        country: "CA", email: undefined, business_profile: { name: shop.name },
        controller: { stripe_dashboard: { type: "full" }, fees: { payer: "account" }, losses: { payments: "stripe" } },
        metadata: { shopId: shop.id },
      }, { idempotencyKey: `connect-${shop.id}` });
      accountId = account.id;
      await db.update(t.shops).set({ stripeAccountId: accountId }).where(eq(t.shops.id, shop.id));
    }
    const base = env.required("APP_URL").replace(/\/$/, "");
    const link = await stripe().accountLinks.create({ account: accountId, type: "account_onboarding", refresh_url: `${base}/dashboard`, return_url: `${base}/dashboard?stripe=done` });
    return Response.redirect(link.url, 303);
  } catch (error) {
    return errorResponse(error);
  }
}
