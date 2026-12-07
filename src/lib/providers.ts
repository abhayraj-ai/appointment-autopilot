// Interfaces to outside services. The engine only sees these, so tests run
// with fakes and production swaps in Twilio, Stripe and the AI Gateway.
import type { Intent, ReplyContext } from "./replies";

export interface SmsSender {
  send(input: { from: string; to: string; body: string }): Promise<{ id: string }>;
}

export interface Payments {
  // Checkout on the shop's own Stripe account (Connect); money goes to the shop.
  createDepositCheckout(input: {
    accountId: string; amountCents: number; currency: string; bookingId: string;
    description: string; successUrl: string; cancelUrl: string; expiresAt: Date;
  }): Promise<{ id: string; url: string }>;
  refund(input: { accountId: string; paymentIntentId: string; bookingId: string }): Promise<void>;
}

export interface IntentReader {
  read(text: string, ctx: ReplyContext & { shop: string }): Promise<Intent>;
}

export type PostDraftInput = { shop: string; services: string[]; voice: string | null; facts: string[]; openSlotsThisWeek: number; bookingLink: string };

export type PlanInput = { businessName: string; businessType: string; answers: Record<string, unknown> };
export type Plan = {
  headline: string;
  summary: string;
  agents: { name: string; does: string[]; outcome: string }[];
  roadmap: { month3: string; month6: string; month9: string };
  firstWeek: string[];
};

// AI writing for the marketing agent and the free plan.
export interface Writer {
  draftPosts(input: PostDraftInput): Promise<string[]>;
  plan(input: PlanInput): Promise<Plan>;
}

export type Providers = {
  sms: SmsSender;
  payments: Payments;
  intents: IntentReader;
  writer: Writer;
  baseUrl: string; // public URL of the app, for links in texts
  now: () => Date;
};
