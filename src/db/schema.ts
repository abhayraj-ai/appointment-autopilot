import { sql } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().default(sql`gen_random_uuid()`);
const created = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const shopRef = () => uuid("shop_id").notNull().references(() => shops.id, { onDelete: "cascade" });

// One row per client business. Every other table is scoped by shop_id.
export const shops = pgTable("shops", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("America/Toronto"),
  ownerUserId: text("owner_user_id"),            // Clerk user id of the owner
  ownerPhone: text("owner_phone"),               // forwards questions; E.164
  smsNumber: text("sms_number"),                 // the shop's Twilio number, E.164
  stripeAccountId: text("stripe_account_id"),    // Stripe Connect account (money goes to the shop)
  currency: text("currency").notNull().default("cad"),
  depositCents: integer("deposit_cents").notNull().default(0),
  refundWindowHours: integer("refund_window_hours").notNull().default(24),
  confirmDeadlineHours: integer("confirm_deadline_hours").notNull().default(3),
  autoRelease: boolean("auto_release").notNull().default(true),
  releaseGraceMinutes: integer("release_grace_minutes").notNull().default(30),
  offerHoldMinutes: integer("offer_hold_minutes").notNull().default(15),
  reviewUrl: text("review_url"),
  reviewDelayHours: integer("review_delay_hours").notNull().default(2),
  quietStartHour: integer("quiet_start_hour").notNull().default(21),
  quietEndHour: integer("quiet_end_hour").notNull().default(8),
  openHour: integer("open_hour").notNull().default(10),
  closeHour: integer("close_hour").notNull().default(19),
  baselineNoShowsPerMonth: integer("baseline_no_shows_per_month"),
  // Operations agent: morning briefing to the owner at this local hour (null = off).
  briefingHour: integer("briefing_hour").default(8),
  // Rebook nudges: used until a client has two visits to learn their rhythm.
  rebookEnabled: boolean("rebook_enabled").notNull().default(true),
  rebookDefaultDays: integer("rebook_default_days").notNull().default(28),
  // Marketing agent
  marketingEnabled: boolean("marketing_enabled").notNull().default(true),
  brandVoice: text("brand_voice"),
  instagramHandle: text("instagram_handle"),
  createdAt: created(),
});

export const services = pgTable("services", {
  id: id(),
  shopId: shopRef(),
  name: text("name").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  priceCents: integer("price_cents").notNull(),
  active: boolean("active").notNull().default(true),
});

export const staff = pgTable("staff", {
  id: id(),
  shopId: shopRef(),
  name: text("name").notNull(),
  phone: text("phone"), // receives the one-tap "did they show?" link
  active: boolean("active").notNull().default(true),
});

export const customers = pgTable("customers", {
  id: id(),
  shopId: shopRef(),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  smsConsentAt: timestamp("sms_consent_at", { withTimezone: true }),
  consentSource: text("consent_source"),
  optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
  createdAt: created(),
}, t => [uniqueIndex("customers_shop_phone").on(t.shopId, t.phone)]);

export type BookingStatus = "pending_deposit" | "booked" | "confirmed" | "cancelled" | "released" | "completed" | "no_show" | "expired";
export type DepositStatus = "none" | "pending" | "paid" | "refunded" | "kept" | "applied";

export const bookings = pgTable("bookings", {
  id: id(),
  shopId: shopRef(),
  serviceId: uuid("service_id").notNull().references(() => services.id),
  staffId: uuid("staff_id").notNull().references(() => staff.id),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
  status: text("status").$type<BookingStatus>().notNull(),
  source: text("source").$type<"booking_page" | "waitlist">().notNull().default("booking_page"),
  priceCents: integer("price_cents").notNull(),
  depositCents: integer("deposit_cents").notNull().default(0),
  depositStatus: text("deposit_status").$type<DepositStatus>().notNull().default("none"),
  stripeCheckoutId: text("stripe_checkout_id"),
  stripePaymentIntentId: text("stripe_payment_intent_id"),
  holdExpiresAt: timestamp("hold_expires_at", { withTimezone: true }),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  refilledFromId: uuid("refilled_from_id"),
  manageToken: text("manage_token").notNull(),
  staffToken: text("staff_token").notNull(),
  createdAt: created(),
}, t => [index("bookings_shop_start").on(t.shopId, t.startsAt), uniqueIndex("bookings_manage_token").on(t.manageToken), uniqueIndex("bookings_staff_token").on(t.staffToken)]);

export const waitlist = pgTable("waitlist", {
  id: id(),
  shopId: shopRef(),
  customerId: uuid("customer_id").notNull().references(() => customers.id),
  serviceId: uuid("service_id").references(() => services.id),
  staffId: uuid("staff_id").references(() => staff.id),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  windowEnd: timestamp("window_end", { withTimezone: true }).notNull(),
  status: text("status").$type<"waiting" | "offered" | "booked" | "expired" | "removed">().notNull().default("waiting"),
  createdAt: created(),
});

export const offers = pgTable("offers", {
  id: id(),
  shopId: shopRef(),
  waitlistId: uuid("waitlist_id").notNull().references(() => waitlist.id),
  freedBookingId: uuid("freed_booking_id").notNull().references(() => bookings.id),
  status: text("status").$type<"sent" | "accepted" | "declined" | "expired">().notNull().default("sent"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: created(),
}, t => [uniqueIndex("offers_freed_waitlist").on(t.freedBookingId, t.waitlistId)]);

export type JobKind = "confirm" | "reminder" | "confirm_deadline" | "release" | "noshow_check" | "auto_complete" | "review" | "offer_expire"
  | "rebook_nudge" | "noshow_followup" | "briefing" | "marketing_draft";

export const jobs = pgTable("jobs", {
  id: id(),
  shopId: shopRef(),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "cascade" }),
  offerId: uuid("offer_id").references(() => offers.id, { onDelete: "cascade" }),
  kind: text("kind").$type<JobKind>().notNull(),
  runAt: timestamp("run_at", { withTimezone: true }).notNull(),
  status: text("status").$type<"pending" | "running" | "done" | "skipped" | "failed">().notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  lockedUntil: timestamp("locked_until", { withTimezone: true }),
  lastError: text("last_error"),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  // Recurring and per-client jobs are deduplicated by key (e.g. briefing:<shop>:<date>).
  dedupeKey: text("dedupe_key"),
  createdAt: created(),
}, t => [index("jobs_due").on(t.status, t.runAt), uniqueIndex("jobs_booking_kind").on(t.bookingId, t.kind), uniqueIndex("jobs_offer_kind").on(t.offerId, t.kind), uniqueIndex("jobs_dedupe").on(t.dedupeKey)]);

export const messages = pgTable("messages", {
  id: id(),
  shopId: shopRef(),
  customerId: uuid("customer_id").references(() => customers.id),
  bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
  direction: text("direction").$type<"in" | "out">().notNull(),
  toPhone: text("to_phone").notNull(),
  body: text("body").notNull(),
  kind: text("kind").notNull(),
  providerId: text("provider_id"),
  createdAt: created(),
}, t => [uniqueIndex("messages_provider_id").on(t.providerId)]);

// Append-only audit trail; also the source for outcome metrics.
export const events = pgTable("events", {
  id: id(),
  shopId: shopRef(),
  bookingId: uuid("booking_id"),
  type: text("type").notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
}, t => [index("events_shop_type").on(t.shopId, t.type, t.createdAt)]);

// Webhook idempotency: each Stripe event / Twilio message is processed once.
export const processedWebhooks = pgTable("processed_webhooks", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull(),
  createdAt: created(),
});

// Shared memory: what the shop knows about a client (or about itself, when
// customer_id is null). Every agent reads it; replies, visits and the owner
// write to it.
export const memories = pgTable("memories", {
  id: id(),
  shopId: shopRef(),
  customerId: uuid("customer_id").references(() => customers.id, { onDelete: "cascade" }),
  text: text("text").notNull(),
  source: text("source").$type<"reply" | "owner" | "visit" | "system">().notNull(),
  createdAt: created(),
}, t => [index("memories_shop_customer").on(t.shopId, t.customerId)]);

export type Memory = typeof memories.$inferSelect;

// Marketing agent drafts; nothing is published without the owner's approval.
export const posts = pgTable("posts", {
  id: id(),
  shopId: shopRef(),
  body: text("body").notNull(),
  status: text("status").$type<"draft" | "approved" | "dismissed">().notNull().default("draft"),
  batch: text("batch").notNull(), // e.g. 2026-W50
  approvedAt: timestamp("approved_at", { withTimezone: true }),
  createdAt: created(),
}, t => [index("posts_shop_status").on(t.shopId, t.status)]);

// Sales funnel: questionnaire answers and the generated plan.
export const leads = pgTable("leads", {
  id: id(),
  token: text("token").notNull().unique(),
  businessName: text("business_name").notNull(),
  businessType: text("business_type").notNull(),
  contactName: text("contact_name").notNull(),
  email: text("email").notNull(),
  phone: text("phone"),
  answers: jsonb("answers").$type<Record<string, unknown>>().notNull(),
  plan: jsonb("plan").$type<Record<string, unknown>>(),
  planSource: text("plan_source").$type<"ai" | "template">(),
  contactConsent: boolean("contact_consent").notNull().default(false),
  createdAt: created(),
});
