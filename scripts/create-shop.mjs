#!/usr/bin/env node
// Installer tool: create or update a shop from a JSON file.
//   DATABASE_URL=... node scripts/create-shop.mjs examples/shop.example.json
// Idempotent on slug: running it again updates settings and adds missing
// services and staff by name.
import { readFile } from "node:fs/promises";
import postgres from "postgres";

const file = process.argv[2];
if (!file || !process.env.DATABASE_URL) { console.error("Usage: DATABASE_URL=... node scripts/create-shop.mjs <shop.json>"); process.exit(2); }
const cfg = JSON.parse(await readFile(file, "utf8"));
const e164 = v => (v == null ? null : /^\+1[2-9]\d{9}$/.test(v) ? v : (() => { throw new Error(`Phone must be E.164 like +14165550100: ${v}`); })());
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const s = cfg.shop;
const settings = {
  name: s.name, timezone: s.timezone ?? "America/Toronto", owner_user_id: s.ownerUserId ?? null,
  owner_phone: e164(s.ownerPhone), sms_number: e164(s.smsNumber), currency: s.currency ?? "cad",
  deposit_cents: s.depositCents ?? 0, refund_window_hours: s.refundWindowHours ?? 24, confirm_deadline_hours: s.confirmDeadlineHours ?? 3,
  auto_release: s.autoRelease ?? true, release_grace_minutes: s.releaseGraceMinutes ?? 30, offer_hold_minutes: s.offerHoldMinutes ?? 15,
  review_url: s.reviewUrl ?? null, review_delay_hours: s.reviewDelayHours ?? 2, quiet_start_hour: s.quietStartHour ?? 21, quiet_end_hour: s.quietEndHour ?? 8,
  open_hour: s.openHour ?? 10, close_hour: s.closeHour ?? 19, baseline_no_shows_per_month: s.baselineNoShowsPerMonth ?? null,
};
try {
  const [shop] = await sql`insert into shops ${sql({ slug: s.slug, ...settings })}
    on conflict (slug) do update set ${sql(settings)} returning id, slug`;
  for (const sv of cfg.services ?? []) {
    const [hit] = await sql`select id from services where shop_id = ${shop.id} and name = ${sv.name}`;
    if (hit) await sql`update services set duration_minutes = ${sv.durationMinutes}, price_cents = ${sv.priceCents}, active = true where id = ${hit.id}`;
    else await sql`insert into services (shop_id, name, duration_minutes, price_cents) values (${shop.id}, ${sv.name}, ${sv.durationMinutes}, ${sv.priceCents})`;
  }
  for (const st of cfg.staff ?? []) {
    const [hit] = await sql`select id from staff where shop_id = ${shop.id} and name = ${st.name}`;
    if (hit) await sql`update staff set phone = ${e164(st.phone)}, active = true where id = ${hit.id}`;
    else await sql`insert into staff (shop_id, name, phone) values (${shop.id}, ${st.name}, ${e164(st.phone)})`;
  }
  console.log(`Shop ready: /book/${shop.slug} (id ${shop.id})`);
} finally { await sql.end(); }
