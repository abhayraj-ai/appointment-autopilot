import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { cancelBooking } from "@/lib/engine";
import { liveProviders } from "@/lib/live-providers";
import { fmtWhen, money } from "@/app/ui/when";

// Server-rendered per request (after connection()), so reading the clock is fine.
const hoursUntil = (d: Date) => (d.getTime() - Date.now()) / 3_600_000;

const label: Record<string, string> = {
  pending_deposit: "Waiting for deposit", booked: "Booked", confirmed: "Confirmed", cancelled: "Cancelled",
  released: "Released", completed: "Completed", no_show: "Missed", expired: "Hold expired",
};

export default function ManagePage({ params, searchParams }: PageProps<"/b/[token]">) {
  return (
    <main className="mx-auto w-full max-w-xl px-5 py-10">
      <Suspense fallback={<p className="text-muted">Loading…</p>}><Manage params={params} searchParams={searchParams} /></Suspense>
    </main>
  );
}

async function Manage({ params, searchParams }: Pick<PageProps<"/b/[token]">, "params" | "searchParams">) {
  await connection();
  const { token } = await params;
  const paid = (await searchParams).paid === "1";
  const db = getDb();
  const [row] = await db.select().from(t.bookings)
    .innerJoin(t.shops, eq(t.bookings.shopId, t.shops.id)).innerJoin(t.services, eq(t.bookings.serviceId, t.services.id)).innerJoin(t.staff, eq(t.bookings.staffId, t.staff.id))
    .where(eq(t.bookings.manageToken, token));
  if (!row) notFound();
  const { bookings: b, shops: shop, services: service, staff } = row;
  const hoursLeft = hoursUntil(b.startsAt);
  const canCancel = (b.status === "booked" || b.status === "confirmed") && hoursLeft > 0;
  const refundable = hoursLeft >= shop.refundWindowHours;

  async function cancel() {
    "use server";
    await cancelBooking(getDb(), liveProviders(), b.id, "customer");
    redirect(`/b/${token}`);
  }

  return (
    <>
      <p className="text-sm font-semibold text-muted">{shop.name}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">{service.name} with {staff.name}</h1>
      <p className="mt-3 text-lg">{fmtWhen(b.startsAt, shop.timezone)}</p>
      <p className="mt-4 inline-block rounded-full border border-line bg-white px-3 py-1 text-sm font-semibold">{label[b.status] ?? b.status}</p>
      {paid && b.status === "pending_deposit" && <p className="mt-4 text-muted">Payment received. Your booking will show as booked in a moment; refresh this page.</p>}
      {b.depositCents > 0 && <p className="mt-4 text-muted">Deposit {money(b.depositCents)}: {b.depositStatus.replace("_", " ")}.</p>}
      {canCancel && (
        <form action={cancel} className="mt-8 card p-5">
          <p className="text-sm text-muted">
            {b.depositStatus === "paid" ? (refundable ? "Cancelling now refunds your deposit." : `Cancelling within ${shop.refundWindowHours} hours keeps the deposit.`) : "Can't make it? Cancel so someone on the waitlist can take the spot."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            <button className="btn btn-ghost" type="submit">Cancel booking</button>
            <a className="btn btn-primary" href={`/book/${shop.slug}`}>Book a different time</a>
          </div>
        </form>
      )}
    </>
  );
}
