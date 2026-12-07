// The automation engine: bookings, timed jobs, replies, waitlist and deposits.
// Every outside effect goes through `Providers`; every state change is
// guarded by the booking's current status, so retries and duplicate webhooks
// are harmless.
import { randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, ne, notInArray, or, sql } from "drizzle-orm";
import * as t from "@/db/schema";
import type { Booking, Customer, Db, Shop } from "@/db/types";
import { planJobs, depositOutcome } from "./schedule";
import { sms, type Ctx } from "./messages";
import { keyword, decideAction, quickIntent, type Action, type Intent } from "./replies";
import type { Providers } from "./providers";
import { normalizePhone } from "./phone";

const MIN = 60_000, HOUR = 3_600_000;
const ACTIVE: t.BookingStatus[] = ["pending_deposit", "booked", "confirmed"];
const token = () => randomBytes(18).toString("base64url");

export class BookingError extends Error {
  constructor(public code: "SHOP_NOT_FOUND" | "SERVICE_NOT_FOUND" | "STAFF_NOT_FOUND" | "SLOT_TAKEN" | "OUTSIDE_HOURS" | "TOO_SOON" | "BAD_PHONE" | "CONSENT_REQUIRED", message: string) { super(message); this.name = "BookingError"; }
}

async function log(db: Db, shopId: string, type: string, bookingId: string | null, data: Record<string, unknown> = {}) {
  await db.insert(t.events).values({ shopId, bookingId, type, data });
}

// ---- context helpers --------------------------------------------------------

async function loadBooking(db: Db, id: string) {
  const [row] = await db.select().from(t.bookings)
    .innerJoin(t.shops, eq(t.bookings.shopId, t.shops.id))
    .innerJoin(t.customers, eq(t.bookings.customerId, t.customers.id))
    .innerJoin(t.services, eq(t.bookings.serviceId, t.services.id))
    .innerJoin(t.staff, eq(t.bookings.staffId, t.staff.id))
    .where(eq(t.bookings.id, id));
  return row ? { booking: row.bookings, shop: row.shops, customer: row.customers, service: row.services, staff: row.staff } : null;
}
type Loaded = NonNullable<Awaited<ReturnType<typeof loadBooking>>>;

const ctxOf = (l: Loaded, link?: string): Ctx => ({ shop: l.shop.name, timezone: l.shop.timezone, customer: l.customer.name, service: l.service.name, startsAt: l.booking.startsAt, staff: l.staff.name, link });
const bookLink = (p: Providers, shop: Shop) => `${p.baseUrl}/book/${shop.slug}`;
const manageLink = (p: Providers, b: Booking) => `${p.baseUrl}/b/${b.manageToken}`;

// Timed jobs run in strict mode so a failed send throws and the job retries.
// Texts sent while handling a request never undo the change they report:
// a failure is logged instead.
const strictSends = new AsyncLocalStorage<boolean>();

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
async function textCustomer(db: Db, p: Providers, shop: Shop, customer: Customer, body: string, kind: string, bookingId: string | null, opts: { evenIfOptedOut?: boolean } = {}) {
  if (!shop.smsNumber) return false;
  if (!opts.evenIfOptedOut && (customer.optedOutAt || !customer.smsConsentAt)) return false;
  return deliver(db, p, shop, customer.phone, body, kind, bookingId, customer.id);
}

async function textStaffOrOwner(db: Db, p: Providers, shop: Shop, to: string | null, body: string, kind: string, bookingId: string | null) {
  if (!shop.smsNumber || !to) return false;
  return deliver(db, p, shop, to, body, kind, bookingId, null);
}

async function slotFree(db: Db, staffId: string, startsAt: Date, endsAt: Date, exceptId?: string) {
  const clash = await db.select({ id: t.bookings.id }).from(t.bookings).where(and(
    eq(t.bookings.staffId, staffId), inArray(t.bookings.status, ACTIVE),
    lt(t.bookings.startsAt, endsAt), gt(t.bookings.endsAt, startsAt),
    exceptId ? ne(t.bookings.id, exceptId) : undefined,
  )).limit(1);
  return clash.length === 0;
}

export async function scheduleJobs(db: Db, booking: Booking, shop: Shop, now: Date) {
  const planned = planJobs({ startsAt: booking.startsAt, endsAt: booking.endsAt, createdAt: now, hasDeposit: booking.depositStatus === "paid" }, shop);
  if (planned.length) await db.insert(t.jobs).values(planned.map(j => ({ shopId: shop.id, bookingId: booking.id, kind: j.kind, runAt: j.runAt }))).onConflictDoNothing();
}

async function skipJobs(db: Db, bookingId: string, kinds: t.JobKind[]) {
  await db.update(t.jobs).set({ status: "skipped" }).where(and(eq(t.jobs.bookingId, bookingId), inArray(t.jobs.kind, kinds), eq(t.jobs.status, "pending")));
}

// ---- booking ----------------------------------------------------------------

export type NewBooking = { shopSlug: string; serviceId: string; staffId: string; startsAt: Date; name: string; phone: string; consent: boolean };

export async function createBooking(db: Db, p: Providers, input: NewBooking, opts: { source?: "booking_page" | "waitlist"; refilledFromId?: string; confirmed?: boolean } = {}) {
  const now = p.now();
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.slug, input.shopSlug));
  if (!shop) throw new BookingError("SHOP_NOT_FOUND", "This booking page doesn't exist.");
  const [service] = await db.select().from(t.services).where(and(eq(t.services.id, input.serviceId), eq(t.services.shopId, shop.id), eq(t.services.active, true)));
  if (!service) throw new BookingError("SERVICE_NOT_FOUND", "Choose a service.");
  const [member] = await db.select().from(t.staff).where(and(eq(t.staff.id, input.staffId), eq(t.staff.shopId, shop.id), eq(t.staff.active, true)));
  if (!member) throw new BookingError("STAFF_NOT_FOUND", "Choose who you'd like to book with.");
  if (!input.consent) throw new BookingError("CONSENT_REQUIRED", "Agree to appointment texts to book; they're how we confirm and remind you.");
  const phone = normalizePhone(input.phone);
  if (!phone) throw new BookingError("BAD_PHONE", "Enter a 10-digit Canadian or US mobile number.");
  const startsAt = input.startsAt, endsAt = new Date(startsAt.getTime() + service.durationMinutes * MIN);
  if (startsAt.getTime() < now.getTime() + 30 * MIN) throw new BookingError("TOO_SOON", "Pick a time at least 30 minutes from now.");
  if (!withinHours(shop, startsAt, endsAt)) throw new BookingError("OUTSIDE_HOURS", "That time is outside opening hours.");

  return db.transaction(async tx => {
    // Serialize bookings per staff member so two people can't take one slot.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${member.id}))`);
    if (!(await slotFree(tx, member.id, startsAt, endsAt))) throw new BookingError("SLOT_TAKEN", "That time was just taken. Pick another.");
    const [customer] = await tx.insert(t.customers).values({ shopId: shop.id, name: input.name.trim().slice(0, 80), phone, smsConsentAt: now, consentSource: opts.source ?? "booking_page" })
      .onConflictDoUpdate({ target: [t.customers.shopId, t.customers.phone], set: { name: input.name.trim().slice(0, 80), smsConsentAt: now, consentSource: opts.source ?? "booking_page", optedOutAt: null } })
      .returning();
    const needsDeposit = shop.depositCents > 0 && !!shop.stripeAccountId;
    const [booking] = await tx.insert(t.bookings).values({
      shopId: shop.id, serviceId: service.id, staffId: member.id, customerId: customer.id, startsAt, endsAt,
      status: needsDeposit ? "pending_deposit" : opts.confirmed ? "confirmed" : "booked",
      confirmedAt: opts.confirmed && !needsDeposit ? now : null,
      source: opts.source ?? "booking_page", refilledFromId: opts.refilledFromId ?? null,
      priceCents: service.priceCents, depositCents: needsDeposit ? shop.depositCents : 0, depositStatus: needsDeposit ? "pending" : "none",
      holdExpiresAt: needsDeposit ? new Date(now.getTime() + 30 * MIN) : null,
      manageToken: token(), staffToken: token(),
    }).returning();
    await log(tx, shop.id, "booking_created", booking.id, { source: booking.source, needsDeposit });
    return { shop, booking, customer, service, staff: member, needsDeposit };
  }).then(async r => {
    const l: Loaded = { booking: r.booking, shop: r.shop, customer: r.customer, service: r.service, staff: r.staff };
    if (r.needsDeposit) {
      const checkout = await p.payments.createDepositCheckout({
        accountId: r.shop.stripeAccountId!, amountCents: r.booking.depositCents, currency: r.shop.currency, bookingId: r.booking.id,
        description: `Deposit: ${r.service.name} at ${r.shop.name}`, successUrl: `${manageLink(p, r.booking)}?paid=1`, cancelUrl: manageLink(p, r.booking),
        expiresAt: r.booking.holdExpiresAt!,
      });
      await db.update(t.bookings).set({ stripeCheckoutId: checkout.id }).where(eq(t.bookings.id, r.booking.id));
      return { bookingId: r.booking.id, manageToken: r.booking.manageToken, checkoutUrl: checkout.url, status: r.booking.status };
    }
    await scheduleJobs(db, r.booking, r.shop, now);
    await textCustomer(db, p, r.shop, r.customer, sms.booked(ctxOf(l)), "booked", r.booking.id);
    return { bookingId: r.booking.id, manageToken: r.booking.manageToken, checkoutUrl: null, status: r.booking.status };
  });
}

function withinHours(shop: Shop, start: Date, end: Date) {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: shop.timezone, hour: "numeric", minute: "numeric", hour12: false });
  const mins = (d: Date) => { const parts = fmt.formatToParts(d); return Number(parts.find(x => x.type === "hour")!.value) % 24 * 60 + Number(parts.find(x => x.type === "minute")!.value); };
  const s = mins(start), e = mins(end);
  return s >= shop.openHour * 60 && e <= shop.closeHour * 60 && e > s;
}

// Stripe told us the deposit was paid.
export async function onDepositPaid(db: Db, p: Providers, input: { bookingId: string; checkoutId: string; paymentIntentId: string | null }) {
  const l = await loadBooking(db, input.bookingId);
  if (!l || l.booking.stripeCheckoutId !== input.checkoutId) return "ignored";
  if (l.booking.depositStatus !== "pending") return "duplicate";
  const now = p.now();
  if (l.booking.status !== "pending_deposit") {
    // The hold expired before payment completed: give the money back.
    await db.update(t.bookings).set({ depositStatus: "refunded", stripePaymentIntentId: input.paymentIntentId }).where(eq(t.bookings.id, l.booking.id));
    if (input.paymentIntentId && l.shop.stripeAccountId) await p.payments.refund({ accountId: l.shop.stripeAccountId, paymentIntentId: input.paymentIntentId, bookingId: l.booking.id });
    await log(db, l.shop.id, "deposit_refunded_late_payment", l.booking.id);
    return "refunded";
  }
  const status = l.booking.source === "waitlist" ? "confirmed" : "booked";
  const [booking] = await db.update(t.bookings).set({ status, depositStatus: "paid", stripePaymentIntentId: input.paymentIntentId, holdExpiresAt: null, confirmedAt: status === "confirmed" ? now : null })
    .where(and(eq(t.bookings.id, l.booking.id), eq(t.bookings.status, "pending_deposit"))).returning();
  if (!booking) return "duplicate";
  await log(db, l.shop.id, "deposit_paid", booking.id, { cents: booking.depositCents });
  await scheduleJobs(db, booking, l.shop, now);
  await textCustomer(db, p, l.shop, l.customer, sms.booked(ctxOf({ ...l, booking })), "booked", booking.id);
  return "booked";
}

// ---- cancellations, no-shows, completion -------------------------------------

async function settleDeposit(db: Db, p: Providers, l: Loaded, event: "cancelled" | "no_show" | "completed" | "released") {
  if (l.booking.depositStatus !== "paid") return null;
  const outcome = depositOutcome(event, l.booking.startsAt, p.now(), l.shop.refundWindowHours);
  if (outcome === "refund" && l.booking.stripePaymentIntentId && l.shop.stripeAccountId) {
    await p.payments.refund({ accountId: l.shop.stripeAccountId, paymentIntentId: l.booking.stripePaymentIntentId, bookingId: l.booking.id });
  }
  const depositStatus = outcome === "refund" ? "refunded" : outcome === "keep" ? "kept" : "applied";
  await db.update(t.bookings).set({ depositStatus }).where(eq(t.bookings.id, l.booking.id));
  await log(db, l.shop.id, `deposit_${depositStatus}`, l.booking.id, { cents: l.booking.depositCents, event });
  return outcome;
}

export async function cancelBooking(db: Db, p: Providers, bookingId: string, by: "customer" | "shop") {
  const l = await loadBooking(db, bookingId);
  if (!l) return null;
  const [booking] = await db.update(t.bookings).set({ status: "cancelled", closedAt: p.now() })
    .where(and(eq(t.bookings.id, bookingId), inArray(t.bookings.status, ["booked", "confirmed"]))).returning();
  if (!booking) return null;
  await skipJobs(db, bookingId, ["confirm", "reminder", "confirm_deadline", "release", "noshow_check", "auto_complete", "review"]);
  await log(db, l.shop.id, "booking_cancelled", bookingId, { by, hoursBefore: (l.booking.startsAt.getTime() - p.now().getTime()) / HOUR });
  const outcome = await settleDeposit(db, p, { ...l, booking: { ...l.booking, status: "cancelled" } }, "cancelled");
  await textCustomer(db, p, l.shop, l.customer, sms.cancelled(ctxOf(l, bookLink(p, l.shop)), outcome === "refund", outcome !== null), "cancelled", bookingId);
  await startRefill(db, p, bookingId);
  return { outcome };
}

export async function markNoShow(db: Db, p: Providers, staffToken: string) {
  const [b] = await db.select().from(t.bookings).where(eq(t.bookings.staffToken, staffToken));
  if (!b) return "not_found";
  if (b.status === "no_show") return "already";
  if (p.now().getTime() < b.startsAt.getTime()) return "too_early";
  // Allowed until the end of the day after the appointment, even if it was
  // already auto-completed (the barber may tap late).
  if (p.now().getTime() > b.endsAt.getTime() + 24 * HOUR) return "too_late";
  const [booking] = await db.update(t.bookings).set({ status: "no_show", closedAt: p.now() })
    .where(and(eq(t.bookings.id, b.id), inArray(t.bookings.status, ["booked", "confirmed", "completed"]))).returning();
  if (!booking) return "not_allowed";
  await skipJobs(db, b.id, ["auto_complete", "review"]);
  await log(db, b.shopId, "no_show", b.id);
  if (b.depositStatus === "paid" || b.depositStatus === "applied") {
    await db.update(t.bookings).set({ depositStatus: "kept" }).where(eq(t.bookings.id, b.id));
    await log(db, b.shopId, "deposit_kept", b.id, { cents: b.depositCents, event: "no_show" });
  }
  return "marked";
}

// ---- waitlist ---------------------------------------------------------------

export async function joinWaitlist(db: Db, p: Providers, input: { shopSlug: string; name: string; phone: string; consent: boolean; serviceId?: string | null; staffId?: string | null; windowStart: Date; windowEnd: Date }) {
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.slug, input.shopSlug));
  if (!shop) throw new BookingError("SHOP_NOT_FOUND", "This booking page doesn't exist.");
  if (!input.consent) throw new BookingError("CONSENT_REQUIRED", "Agree to texts so we can offer you an opening.");
  const phone = normalizePhone(input.phone);
  if (!phone) throw new BookingError("BAD_PHONE", "Enter a 10-digit Canadian or US mobile number.");
  const now = p.now();
  const [customer] = await db.insert(t.customers).values({ shopId: shop.id, name: input.name.trim().slice(0, 80), phone, smsConsentAt: now, consentSource: "waitlist" })
    .onConflictDoUpdate({ target: [t.customers.shopId, t.customers.phone], set: { smsConsentAt: now, optedOutAt: null } }).returning();
  const [entry] = await db.insert(t.waitlist).values({ shopId: shop.id, customerId: customer.id, serviceId: input.serviceId ?? null, staffId: input.staffId ?? null, windowStart: input.windowStart, windowEnd: input.windowEnd }).returning();
  await log(db, shop.id, "waitlist_joined", null, { waitlistId: entry.id });
  return entry;
}

// A slot opened up (cancel, release, expired hold). Offer it to the next
// person on the waitlist whose window and preferences match.
export async function startRefill(db: Db, p: Providers, freedBookingId: string) {
  const l = await loadBooking(db, freedBookingId);
  if (!l) return "none";
  const now = p.now();
  if (l.booking.startsAt.getTime() < now.getTime() + 45 * MIN) return "too_late";
  if (!(await slotFree(db, l.booking.staffId, l.booking.startsAt, l.booking.endsAt))) return "filled";
  const tried = db.select({ id: t.offers.waitlistId }).from(t.offers).where(eq(t.offers.freedBookingId, freedBookingId));
  const [candidate] = await db.select().from(t.waitlist).innerJoin(t.customers, eq(t.waitlist.customerId, t.customers.id)).where(and(
    eq(t.waitlist.shopId, l.shop.id), eq(t.waitlist.status, "waiting"),
    lte(t.waitlist.windowStart, l.booking.startsAt), gte(t.waitlist.windowEnd, l.booking.endsAt),
    or(isNull(t.waitlist.serviceId), eq(t.waitlist.serviceId, l.booking.serviceId)),
    or(isNull(t.waitlist.staffId), eq(t.waitlist.staffId, l.booking.staffId)),
    ne(t.waitlist.customerId, l.booking.customerId), isNull(t.customers.optedOutAt),
    notInArray(t.waitlist.id, tried),
  )).orderBy(asc(t.waitlist.createdAt)).limit(1);
  if (!candidate) { await log(db, l.shop.id, "refill_no_candidate", freedBookingId); return "none"; }
  const expiresAt = new Date(Math.min(now.getTime() + l.shop.offerHoldMinutes * MIN, l.booking.startsAt.getTime() - 30 * MIN));
  const [offer] = await db.insert(t.offers).values({ shopId: l.shop.id, waitlistId: candidate.waitlist.id, freedBookingId, expiresAt }).onConflictDoNothing().returning();
  if (!offer) return "duplicate";
  await db.update(t.waitlist).set({ status: "offered" }).where(eq(t.waitlist.id, candidate.waitlist.id));
  await db.insert(t.jobs).values({ shopId: l.shop.id, offerId: offer.id, kind: "offer_expire", runAt: expiresAt }).onConflictDoNothing();
  await textCustomer(db, p, l.shop, candidate.customers, sms.offer(ctxOf(l), Math.round((expiresAt.getTime() - now.getTime()) / MIN)), "offer", null);
  await log(db, l.shop.id, "offer_sent", freedBookingId, { offerId: offer.id });
  return "offered";
}

async function openOfferFor(db: Db, shopId: string, customerId: string, now: Date) {
  const [row] = await db.select().from(t.offers).innerJoin(t.waitlist, eq(t.offers.waitlistId, t.waitlist.id)).where(and(
    eq(t.offers.shopId, shopId), eq(t.waitlist.customerId, customerId), eq(t.offers.status, "sent"), gt(t.offers.expiresAt, now),
  )).orderBy(asc(t.offers.createdAt)).limit(1);
  return row?.offers ?? null;
}

async function acceptOffer(db: Db, p: Providers, offerId: string, customer: Customer) {
  const [offer] = await db.update(t.offers).set({ status: "accepted" }).where(and(eq(t.offers.id, offerId), eq(t.offers.status, "sent"), gt(t.offers.expiresAt, p.now()))).returning();
  const freed = offer ? await loadBooking(db, offer.freedBookingId) : null;
  if (!offer || !freed) return "expired";
  try {
    const r = await createBooking(db, p, {
      shopSlug: freed.shop.slug, serviceId: freed.booking.serviceId, staffId: freed.booking.staffId, startsAt: freed.booking.startsAt,
      name: customer.name, phone: customer.phone, consent: true,
    }, { source: "waitlist", refilledFromId: freed.booking.id, confirmed: true });
    await db.update(t.waitlist).set({ status: "booked" }).where(eq(t.waitlist.id, offer.waitlistId));
    await db.update(t.jobs).set({ status: "skipped" }).where(and(eq(t.jobs.offerId, offer.id), eq(t.jobs.status, "pending")));
    await log(db, freed.shop.id, "slot_refilled", r.bookingId, { from: freed.booking.id, offerId: offer.id });
    if (r.checkoutUrl) await textCustomer(db, p, freed.shop, customer, sms.depositLink({ ...ctxOf(freed), customer: customer.name, link: r.checkoutUrl }), "deposit_link", r.bookingId);
    return "booked";
  } catch (error) {
    if (error instanceof BookingError && error.code === "SLOT_TAKEN") {
      await textCustomer(db, p, freed.shop, customer, sms.offerTaken(ctxOf(freed)), "offer_taken", null);
      await db.update(t.waitlist).set({ status: "waiting" }).where(eq(t.waitlist.id, offer.waitlistId));
      return "taken";
    }
    throw error;
  }
}

// ---- inbound texts ----------------------------------------------------------

export async function handleInbound(db: Db, p: Providers, input: { from: string; to: string; body: string; providerId: string }) {
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.smsNumber, input.to));
  if (!shop) return { handled: "unknown_number" as const };
  const from = normalizePhone(input.from);
  const [customer] = from ? await db.select().from(t.customers).where(and(eq(t.customers.shopId, shop.id), eq(t.customers.phone, from))) : [];
  const inserted = await db.insert(t.messages).values({ shopId: shop.id, customerId: customer?.id ?? null, direction: "in", toPhone: input.to, body: input.body.slice(0, 1600), kind: "reply", providerId: input.providerId }).onConflictDoNothing().returning();
  if (!inserted.length) return { handled: "duplicate" as const };
  if (!customer) {
    await textStaffOrOwner(db, p, shop, shop.ownerPhone, sms.ownerForward({ shop: shop.name, timezone: shop.timezone, customer: input.from, service: "", startsAt: p.now() }, input.body), "owner_forward", null);
    return { handled: "unknown_sender" as const };
  }

  const kw = keyword(input.body);
  if (kw === "stop") {
    await db.update(t.customers).set({ optedOutAt: p.now() }).where(eq(t.customers.id, customer.id));
    await textCustomer(db, p, shop, customer, sms.stopped(shop.name), "stopped", null, { evenIfOptedOut: true });
    await log(db, shop.id, "opted_out", null, { customerId: customer.id });
    return { handled: "stop" as const };
  }
  if (kw === "start") {
    const [c] = await db.update(t.customers).set({ optedOutAt: null, smsConsentAt: p.now(), consentSource: "start_keyword" }).where(eq(t.customers.id, customer.id)).returning();
    await textCustomer(db, p, shop, c, sms.restarted(shop.name), "restarted", null);
    return { handled: "start" as const };
  }
  if (kw === "help") {
    await textCustomer(db, p, shop, customer, sms.help(shop.name), "help", null, { evenIfOptedOut: true });
    return { handled: "help" as const };
  }
  if (customer.optedOutAt) return { handled: "opted_out" as const };

  const now = p.now();
  const [next] = await db.select().from(t.bookings).where(and(eq(t.bookings.customerId, customer.id), inArray(t.bookings.status, ACTIVE), gt(t.bookings.endsAt, now)))
    .orderBy(asc(t.bookings.startsAt)).limit(1);
  const offer = await openOfferFor(db, shop.id, customer.id, now);
  const ctx = { hasUpcomingBooking: !!next, bookingStatus: next?.status ?? null, hasOpenOffer: !!offer };

  let intent: Intent;
  try { intent = await p.intents.read(input.body, { ...ctx, shop: shop.name }); }
  catch { intent = quickIntent(input.body) ?? { intent: "question", minutesLate: null, summary: "AI unavailable" }; }
  const action: Action = decideAction(intent, ctx);
  await log(db, shop.id, "reply_interpreted", next?.id ?? null, { intent: intent.intent, action: action.type });

  const l = next ? (await loadBooking(db, next.id))! : null;
  switch (action.type) {
    case "confirm": {
      const [b] = await db.update(t.bookings).set({ status: "confirmed", confirmedAt: now }).where(and(eq(t.bookings.id, l!.booking.id), eq(t.bookings.status, "booked"))).returning();
      await skipJobs(db, l!.booking.id, ["confirm_deadline", "release"]);
      if (b) await textCustomer(db, p, shop, customer, sms.confirmed(ctxOf(l!)), "confirmed", b.id);
      break;
    }
    case "cancel": await cancelBooking(db, p, l!.booking.id, "customer"); break;
    case "reschedule": await textCustomer(db, p, shop, customer, sms.reschedule(ctxOf(l!, manageLink(p, l!.booking))), "reschedule", l!.booking.id); break;
    case "late":
      await textStaffOrOwner(db, p, shop, l!.staff.phone ?? shop.ownerPhone, sms.staffLate(ctxOf(l!), action.minutes), "staff_late", l!.booking.id);
      await textCustomer(db, p, shop, customer, sms.lateNoted(ctxOf(l!)), "late_noted", l!.booking.id);
      break;
    case "accept_offer": await acceptOffer(db, p, offer!.id, customer); break;
    case "decline_offer":
      await db.update(t.offers).set({ status: "declined" }).where(eq(t.offers.id, offer!.id));
      await db.update(t.waitlist).set({ status: "waiting" }).where(eq(t.waitlist.id, offer!.waitlistId));
      await startRefill(db, p, offer!.freedBookingId);
      break;
    case "forward": {
      const c: Ctx = l ? ctxOf(l) : { shop: shop.name, timezone: shop.timezone, customer: customer.name, service: "", startsAt: now };
      await textStaffOrOwner(db, p, shop, shop.ownerPhone, sms.ownerForward(c, input.body), "owner_forward", l?.booking.id ?? null);
      await textCustomer(db, p, shop, customer, sms.forwarded(c), "forwarded", l?.booking.id ?? null);
      break;
    }
  }
  return { handled: action.type };
}

// ---- timed jobs -------------------------------------------------------------

export async function runDueJobs(db: Db, p: Providers, limit = 50) {
  const now = p.now();
  await expireHolds(db, p, now);
  // Claim due jobs atomically so overlapping cron runs never double-send.
  const claimed = await db.update(t.jobs).set({ status: "running", lockedUntil: new Date(now.getTime() + 5 * MIN), attempts: sql`${t.jobs.attempts} + 1` })
    .where(inArray(t.jobs.id, db.select({ id: t.jobs.id }).from(t.jobs).where(and(
      lte(t.jobs.runAt, now),
      or(eq(t.jobs.status, "pending"), and(eq(t.jobs.status, "running"), lt(t.jobs.lockedUntil, now))),
    )).orderBy(asc(t.jobs.runAt)).limit(limit))).returning();
  // UPDATE … RETURNING has no guaranteed order; run in due-time order so a
  // visit is completed before its review request.
  claimed.sort((a, b) => a.runAt.getTime() - b.runAt.getTime());
  const results: { id: string; kind: string; result: string }[] = [];
  for (const job of claimed) {
    try {
      const result = await strictSends.run(true, () => runJob(db, p, job));
      await db.update(t.jobs).set({ status: result === "skipped" ? "skipped" : "done", lockedUntil: null }).where(eq(t.jobs.id, job.id));
      results.push({ id: job.id, kind: job.kind, result });
    } catch (error) {
      const retry = job.attempts < 3;
      await db.update(t.jobs).set({ status: retry ? "pending" : "failed", runAt: new Date(now.getTime() + 5 * MIN), lockedUntil: null, lastError: error instanceof Error ? error.message.slice(0, 300) : "failed" }).where(eq(t.jobs.id, job.id));
      results.push({ id: job.id, kind: job.kind, result: retry ? "retry" : "failed" });
    }
  }
  return results;
}

async function expireHolds(db: Db, p: Providers, now: Date) {
  const expired = await db.update(t.bookings).set({ status: "expired", closedAt: now })
    .where(and(eq(t.bookings.status, "pending_deposit"), lt(t.bookings.holdExpiresAt, now))).returning();
  for (const b of expired) {
    await log(db, b.shopId, "hold_expired", b.id);
    if (b.source === "waitlist" && b.refilledFromId) await startRefill(db, p, b.refilledFromId);
  }
}

async function runJob(db: Db, p: Providers, job: typeof t.jobs.$inferSelect): Promise<string> {
  const now = p.now();
  if (job.kind === "offer_expire") {
    const [offer] = await db.update(t.offers).set({ status: "expired" }).where(and(eq(t.offers.id, job.offerId!), eq(t.offers.status, "sent"))).returning();
    if (!offer) return "skipped";
    // No answer: keep them on the list for future openings, try the next person.
    await db.update(t.waitlist).set({ status: "waiting" }).where(eq(t.waitlist.id, offer.waitlistId));
    await startRefill(db, p, offer.freedBookingId);
    return "expired";
  }
  const l = await loadBooking(db, job.bookingId!);
  if (!l) return "skipped";
  const { booking, shop, customer } = l;
  const live = booking.status === "booked" || booking.status === "confirmed";
  switch (job.kind) {
    case "confirm":
      if (booking.status !== "booked") return "skipped";
      await textCustomer(db, p, shop, customer, sms.confirm(ctxOf(l)), "confirm", booking.id);
      return "sent";
    case "reminder":
      if (!live) return "skipped";
      await textCustomer(db, p, shop, customer, sms.reminder(ctxOf(l)), "reminder", booking.id);
      return "sent";
    case "confirm_deadline":
      if (booking.status !== "booked" || booking.depositStatus === "paid") return "skipped";
      await textCustomer(db, p, shop, customer, sms.lastChance(ctxOf(l), shop.releaseGraceMinutes), "last_chance", booking.id);
      await db.insert(t.jobs).values({ shopId: shop.id, bookingId: booking.id, kind: "release", runAt: new Date(now.getTime() + shop.releaseGraceMinutes * MIN) }).onConflictDoNothing();
      return "sent";
    case "release": {
      const [b] = await db.update(t.bookings).set({ status: "released", closedAt: now }).where(and(eq(t.bookings.id, booking.id), eq(t.bookings.status, "booked"))).returning();
      if (!b) return "skipped";
      await skipJobs(db, booking.id, ["reminder", "noshow_check", "auto_complete", "review"]);
      await log(db, shop.id, "booking_released", booking.id);
      await settleDeposit(db, p, { ...l, booking: b }, "released");
      await textCustomer(db, p, shop, customer, sms.released(ctxOf(l, bookLink(p, shop))), "released", booking.id);
      await startRefill(db, p, booking.id);
      return "released";
    }
    case "noshow_check":
      if (!live) return "skipped";
      if (!(await textStaffOrOwner(db, p, shop, l.staff.phone ?? shop.ownerPhone, sms.staffNoShowCheck(ctxOf(l, `${p.baseUrl}/s/${booking.staffToken}`)), "noshow_check", booking.id))) return "skipped";
      return "sent";
    case "auto_complete": {
      const [b] = await db.update(t.bookings).set({ status: "completed", closedAt: now }).where(and(eq(t.bookings.id, booking.id), inArray(t.bookings.status, ["booked", "confirmed"]))).returning();
      if (!b) return "skipped";
      await log(db, shop.id, "booking_completed", booking.id);
      await settleDeposit(db, p, { ...l, booking: b }, "completed");
      return "completed";
    }
    case "review":
      // Asked of every completed visit, never filtered by satisfaction
      // (Google prohibits review gating).
      if (booking.status !== "completed" || !shop.reviewUrl) return "skipped";
      await textCustomer(db, p, shop, customer, sms.review(ctxOf(l, shop.reviewUrl)), "review", booking.id);
      await log(db, shop.id, "review_requested", booking.id);
      return "sent";
  }
  return "skipped";
}
