import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { and, asc, count, desc, eq, gte, inArray, max, sql } from "drizzle-orm";
import { TZDate } from "@date-fns/tz";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { ownerShops } from "@/lib/owner";
import { shopMetrics } from "@/lib/metrics";
import { fmtWhen, money } from "@/app/ui/when";
import { addNote, setPostStatus } from "./actions";

export default function DashboardPage() {
  return (
    <main className="mx-auto w-full max-w-5xl px-5 py-10">
      <Suspense fallback={<p className="text-muted">Loading…</p>}><Dashboard /></Suspense>
    </main>
  );
}

async function Dashboard() {
  await connection();
  const { userId, shops } = await ownerShops();
  if (!userId) redirect("/sign-in");
  if (!shops.length) return <p className="text-muted">No shop is linked to this account yet. Your installer links it during setup.</p>;
  return <div className="space-y-16">{shops.map(shop => <ShopPanel key={shop.id} shop={shop} />)}</div>;
}

async function ShopPanel({ shop }: { shop: typeof t.shops.$inferSelect }) {
  const db = getDb();
  const local = new TZDate(new Date(), shop.timezone);
  const monthStart = new TZDate(local.getFullYear(), local.getMonth(), 1, 0, 0, 0, shop.timezone);
  const monthEnd = new TZDate(local.getFullYear(), local.getMonth() + 1, 1, 0, 0, 0, shop.timezone);
  const m = await shopMetrics(db, shop.id, new Date(monthStart.getTime()), new Date(monthEnd.getTime()));
  const upcoming = await db.select().from(t.bookings)
    .innerJoin(t.customers, eq(t.bookings.customerId, t.customers.id)).innerJoin(t.services, eq(t.bookings.serviceId, t.services.id))
    .where(and(eq(t.bookings.shopId, shop.id), inArray(t.bookings.status, ["booked", "confirmed", "pending_deposit"]), gte(t.bookings.startsAt, new Date())))
    .orderBy(asc(t.bookings.startsAt)).limit(12);
  const [{ waiting }] = await db.select({ waiting: count() }).from(t.waitlist).where(and(eq(t.waitlist.shopId, shop.id), eq(t.waitlist.status, "waiting")));
  const drafts = await db.select().from(t.posts).where(and(eq(t.posts.shopId, shop.id), eq(t.posts.status, "draft"))).orderBy(desc(t.posts.createdAt)).limit(6);
  const clients = await db.select({
    id: t.customers.id, name: t.customers.name, phone: t.customers.phone, optedOut: t.customers.optedOutAt,
    visits: sql<number>`count(${t.bookings.id}) filter (where ${t.bookings.status} = 'completed')::int`,
    noShows: sql<number>`count(${t.bookings.id}) filter (where ${t.bookings.status} = 'no_show')::int`,
    last: max(t.bookings.startsAt),
  }).from(t.customers).leftJoin(t.bookings, eq(t.bookings.customerId, t.customers.id))
    .where(eq(t.customers.shopId, shop.id)).groupBy(t.customers.id).orderBy(desc(max(t.bookings.startsAt))).limit(25);
  const notes = await db.select().from(t.memories).where(eq(t.memories.shopId, shop.id)).orderBy(desc(t.memories.createdAt)).limit(200);
  const notesFor = (id: string | null) => notes.filter(n => n.customerId === id).slice(0, 3);
  const month = new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: shop.timezone }).format(new Date());

  const stats = [
    { label: "No-shows this month", value: String(m.noShows), note: m.baselineNoShows != null ? `Before: about ${m.baselineNoShows} a month` : "No baseline recorded" },
    { label: "Slots refilled from waitlist", value: String(m.slotsRefilled), note: `${money(m.refilledRevenueCents)} in bookings` },
    { label: "Deposits kept", value: money(m.depositsKeptCents), note: "From late cancels and no-shows" },
    { label: "Confirmed by text", value: m.confirmRate == null ? "–" : `${Math.round(m.confirmRate * 100)}%`, note: `${m.appointments} appointments` },
  ];
  return (
    <section aria-labelledby={`shop-${shop.id}`}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 id={`shop-${shop.id}`} className="text-3xl font-semibold tracking-tight">{shop.name}</h1>
          <p className="mt-1 text-muted">Booking link: <a className="underline underline-offset-4" href={`/book/${shop.slug}`}>/book/{shop.slug}</a></p>
        </div>
        {!shop.stripeAccountId && shop.depositCents > 0 && (
          <form action="/api/owner/stripe-connect" method="post"><input type="hidden" name="shopId" value={shop.id} /><button className="btn btn-primary">Connect Stripe for deposits</button></form>
        )}
      </div>
      <div className="mt-6 card p-6 sm:p-8">
        <p className="text-sm font-semibold text-muted">Estimated money recovered in {month}</p>
        <p className="mt-1 text-5xl font-semibold tracking-tight">{money(m.recoveredEstimateCents)}</p>
        <p className="mt-2 text-sm text-muted">No-shows avoided against your old average × your average price, plus refilled slots and kept deposits. An estimate, not an accounting figure.</p>
      </div>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map(s => (
          <div key={s.label} className="card p-5">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="mt-1 text-3xl font-semibold">{s.value}</dd>
            <dd className="mt-1 text-sm text-muted">{s.note}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <div className="card p-5 lg:col-span-2">
          <h2 className="font-semibold">Upcoming</h2>
          {upcoming.length === 0 ? <p className="mt-3 text-muted">No upcoming bookings.</p> : (
            <ul className="mt-3 divide-y divide-line">
              {upcoming.map(({ bookings: b, customers: c, services: s }) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span><span className="font-medium">{c.name}</span> · {s.name}<br /><span className="text-sm text-muted">{fmtWhen(b.startsAt, shop.timezone)}</span></span>
                  <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${b.status === "confirmed" ? "bg-green-50 text-good" : "bg-amber-50 text-warn"}`}>
                    {b.status === "confirmed" ? "Confirmed" : b.status === "pending_deposit" ? "Awaiting deposit" : "Not confirmed yet"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="card p-5">
          <h2 className="font-semibold">Waitlist</h2>
          <p className="mt-3 text-3xl font-semibold">{waiting}</p>
          <p className="text-sm text-muted">people waiting for an opening</p>
          <p className="mt-4 text-sm text-muted">{m.reviewRequests} review requests sent this month.</p>
        </div>
      </div>

      <div id="posts" className="mt-8 card p-5">
        <h2 className="font-semibold">Post ideas for this week</h2>
        <p className="mt-1 text-sm text-muted">Drafted from your services, open slots and shop notes. Edit, approve and copy into Instagram; nothing is posted for you.</p>
        {drafts.length === 0 ? <p className="mt-3 text-muted">No drafts waiting. New ideas arrive Monday mornings.</p> : (
          <ul className="mt-4 grid gap-4 md:grid-cols-2">
            {drafts.map(post => (
              <li key={post.id}>
                <form action={setPostStatus} className="space-y-2">
                  <input type="hidden" name="postId" value={post.id} />
                  <label className="sr-only" htmlFor={`post-${post.id}`}>Post text</label>
                  <textarea id={`post-${post.id}`} name="body" defaultValue={post.body} rows={5} className="field" />
                  <div className="flex gap-2">
                    <button name="status" value="approved" className="btn btn-primary">Approve</button>
                    <button name="status" value="dismissed" className="btn btn-ghost">Dismiss</button>
                  </div>
                </form>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-8 card p-5">
        <h2 className="font-semibold">Clients</h2>
        <p className="mt-1 text-sm text-muted">Notes here are shared memory: reminders, rebook texts and your morning briefing all use them.</p>
        <form action={addNote} className="mt-4 flex flex-wrap gap-2">
          <input type="hidden" name="shopId" value={shop.id} />
          <input type="hidden" name="customerId" value="" />
          <label className="sr-only" htmlFor={`shopnote-${shop.id}`}>Note about the shop</label>
          <input id={`shopnote-${shop.id}`} name="text" className="field max-w-md" placeholder="Shop note, e.g. Walk-ins welcome Saturdays" maxLength={160} required />
          <button className="btn btn-ghost">Add shop note</button>
        </form>
        {notesFor(null).length > 0 && <p className="mt-2 text-sm text-muted">Shop notes: {notesFor(null).map(n => n.text).join(" · ")}</p>}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-muted"><tr><th className="py-2 pr-4 font-semibold">Client</th><th className="py-2 pr-4 font-semibold">Visits</th><th className="py-2 pr-4 font-semibold">No-shows</th><th className="py-2 pr-4 font-semibold">Last booking</th><th className="py-2 font-semibold">Notes</th></tr></thead>
            <tbody className="divide-y divide-line">
              {clients.map(c => (
                <tr key={c.id} className="align-top">
                  <td className="py-3 pr-4"><span className="font-medium">{c.name}</span>{c.optedOut && <span className="block text-xs text-warn">Opted out of texts</span>}</td>
                  <td className="py-3 pr-4">{c.visits}</td>
                  <td className="py-3 pr-4">{c.noShows}</td>
                  <td className="py-3 pr-4 whitespace-nowrap">{c.last ? fmtWhen(new Date(c.last), shop.timezone) : "–"}</td>
                  <td className="py-3">
                    {notesFor(c.id).map(n => <span key={n.id} className="block">{n.text}</span>)}
                    <form action={addNote} className="mt-1 flex gap-2">
                      <input type="hidden" name="shopId" value={shop.id} /><input type="hidden" name="customerId" value={c.id} />
                      <label className="sr-only" htmlFor={`note-${c.id}`}>Add a note about {c.name}</label>
                      <input id={`note-${c.id}`} name="text" className="field min-h-9 py-1" placeholder="Add note" maxLength={160} required />
                      <button className="btn btn-ghost min-h-9 px-3">Save</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
