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

export type Providers = {
  sms: SmsSender;
  payments: Payments;
  intents: IntentReader;
  baseUrl: string; // public URL of the app, for links in texts
  now: () => Date;
};
