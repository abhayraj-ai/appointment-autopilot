// Sending texts and recording events, shared by the engine and the agents.
import { AsyncLocalStorage } from "node:async_hooks";
import * as t from "@/db/schema";
import type { Customer, Db, Shop } from "@/db/types";
import type { Providers } from "./providers";

export async function log(db: Db, shopId: string, type: string, bookingId: string | null, data: Record<string, unknown> = {}) {
  await db.insert(t.events).values({ shopId, bookingId, type, data });
}

// Timed jobs run in strict mode so a failed send throws and the job retries.
// Texts sent while handling a request never undo the change they report:
// a failure is logged instead.
export const strictSends = new AsyncLocalStorage<boolean>();

async function deliver(db: Db, p: Providers, shop: Shop, to: string, body: string, kind: string, bookingId: string | null, customerId: string | null) {
  try {
    const sent = await p.sms.send({ from: shop.smsNumber!, to, body });
    await db.insert(t.messages).values({ shopId: shop.id, customerId, bookingId, direction: "out", toPhone: to, body, kind, providerId: sent.id });
    return true;
  } catch (error) {
    if (strictSends.getStore()) throw error;
    await log(db, shop.id, "sms_failed", bookingId, { kind, error: error instanceof Error ? error.name : "error" });
    return false;
  }
}

// Sends only to customers who consented and have not opted out.
export async function textCustomer(db: Db, p: Providers, shop: Shop, customer: Customer, body: string, kind: string, bookingId: string | null, opts: { evenIfOptedOut?: boolean } = {}) {
  if (!shop.smsNumber) return false;
  if (!opts.evenIfOptedOut && (customer.optedOutAt || !customer.smsConsentAt)) return false;
  return deliver(db, p, shop, customer.phone, body, kind, bookingId, customer.id);
}

export async function textStaffOrOwner(db: Db, p: Providers, shop: Shop, to: string | null, body: string, kind: string, bookingId: string | null) {
  if (!shop.smsNumber || !to) return false;
  return deliver(db, p, shop, to, body, kind, bookingId, null);
}
