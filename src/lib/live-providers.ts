import "server-only";
import Stripe from "stripe";
import twilio from "twilio";
import { generateText, Output } from "ai";
import { intentSchema, INTENT_PROMPT, type Intent } from "./replies";
import type { Providers } from "./providers";
import { env } from "./env";

let stripeClient: Stripe | null = null;
export function stripe() {
  const key = env.required("STRIPE_SECRET_KEY");
  return (stripeClient ??= new Stripe(key));
}

export function liveProviders(): Providers {
  const baseUrl = env.required("APP_URL").replace(/\/$/, "");
  return {
    baseUrl,
    now: () => new Date(),
    sms: {
      async send({ from, to, body }) {
        const client = twilio(env.required("TWILIO_ACCOUNT_SID"), env.required("TWILIO_AUTH_TOKEN"));
        const msg = await client.messages.create({ from, to, body });
        return { id: msg.sid };
      },
    },
    payments: {
      async createDepositCheckout(i) {
        // Created on the shop's connected account, so the money is theirs.
        const session = await stripe().checkout.sessions.create({
          mode: "payment",
          line_items: [{ quantity: 1, price_data: { currency: i.currency, unit_amount: i.amountCents, product_data: { name: i.description } } }],
          success_url: i.successUrl, cancel_url: i.cancelUrl,
          expires_at: Math.floor(i.expiresAt.getTime() / 1000),
          metadata: { bookingId: i.bookingId }, payment_intent_data: { metadata: { bookingId: i.bookingId } },
        }, { stripeAccount: i.accountId, idempotencyKey: `deposit-${i.bookingId}` });
        if (!session.url) throw new Error("Stripe returned no checkout URL");
        return { id: session.id, url: session.url };
      },
      async refund(i) {
        await stripe().refunds.create({ payment_intent: i.paymentIntentId, metadata: { bookingId: i.bookingId } },
          { stripeAccount: i.accountId, idempotencyKey: `refund-${i.bookingId}` });
      },
    },
    intents: {
      // Every reply is read by the model; its answer is schema-checked and then
      // only suggests an action (see decideAction).
      async read(text, ctx): Promise<Intent> {
        const { output } = await generateText({
          model: process.env.AI_INTENT_MODEL || "anthropic/claude-haiku-5.5",
          output: Output.object({ schema: intentSchema }),
          system: INTENT_PROMPT,
          prompt: JSON.stringify({
            shop: ctx.shop,
            customerHasUpcomingBooking: ctx.hasUpcomingBooking,
            bookingStatus: ctx.bookingStatus,
            waitlistOfferOpen: ctx.hasOpenOffer,
            customerMessage: text.slice(0, 1000),
          }),
          maxOutputTokens: 200,
          abortSignal: AbortSignal.timeout(8000),
        });
        return output;
      },
    },
  };
}
