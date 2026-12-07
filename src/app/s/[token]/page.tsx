import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { markNoShow } from "@/lib/engine";
import { liveProviders } from "@/lib/live-providers";
import { fmtWhen } from "@/app/ui/when";

// The barber's one-tap no-show link. Opening it changes nothing (link
// previews in messaging apps fetch pages); only the button does.
export default function StaffPage({ params }: PageProps<"/s/[token]">) {
  return (
    <main className="mx-auto w-full max-w-md px-5 py-10">
      <Suspense fallback={<p className="text-muted">Loading…</p>}><Staff params={params} /></Suspense>
    </main>
  );
}

async function Staff({ params }: Pick<PageProps<"/s/[token]">, "params">) {
  await connection();
  const { token } = await params;
  const [row] = await getDb().select().from(t.bookings)
    .innerJoin(t.shops, eq(t.bookings.shopId, t.shops.id)).innerJoin(t.customers, eq(t.bookings.customerId, t.customers.id)).innerJoin(t.services, eq(t.bookings.serviceId, t.services.id))
    .where(eq(t.bookings.staffToken, token));
  if (!row) notFound();
  const { bookings: b, shops: shop, customers: c, services: s } = row;

  async function noShow() {
    "use server";
    await markNoShow(getDb(), liveProviders(), token);
    redirect(`/s/${token}`);
  }

  return (
    <>
      <p className="text-sm font-semibold text-muted">{shop.name}</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{c.name} · {s.name}</h1>
      <p className="mt-2">{fmtWhen(b.startsAt, shop.timezone)}</p>
      {b.status === "no_show" ? (
        <p className="mt-6 card p-4 font-semibold">Marked as a no-show.{b.depositCents > 0 ? " The deposit is kept." : ""}</p>
      ) : ["booked", "confirmed", "completed"].includes(b.status) ? (
        <form action={noShow} className="mt-6">
          <p className="text-muted">Only tap this if they didn&apos;t come in. If they showed up, you don&apos;t need to do anything.</p>
          <button type="submit" className="btn btn-primary mt-4 w-full">They didn&apos;t show</button>
        </form>
      ) : (
        <p className="mt-6 text-muted">This booking is {b.status.replace("_", " ")}; nothing to do.</p>
      )}
    </>
  );
}
