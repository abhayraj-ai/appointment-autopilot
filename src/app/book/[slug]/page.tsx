import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { BookingForm } from "@/app/ui/booking-form";

export default function BookPage({ params }: PageProps<"/book/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-xl px-5 py-10">
      <Suspense fallback={<p className="text-muted">Loading…</p>}>
        <Booking params={params} />
      </Suspense>
    </main>
  );
}

async function Booking({ params }: { params: PageProps<"/book/[slug]">["params"] }) {
  await connection();
  const { slug } = await params;
  const db = getDb();
  const [shop] = await db.select().from(t.shops).where(eq(t.shops.slug, slug));
  if (!shop) notFound();
  const services = await db.select().from(t.services).where(and(eq(t.services.shopId, shop.id), eq(t.services.active, true))).orderBy(asc(t.services.name));
  const staff = await db.select({ id: t.staff.id, name: t.staff.name }).from(t.staff).where(and(eq(t.staff.shopId, shop.id), eq(t.staff.active, true))).orderBy(asc(t.staff.name));
  const deposit = shop.depositCents > 0 && !!shop.stripeAccountId ? shop.depositCents : 0;
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Book at {shop.name}</h1>
      {deposit > 0 && (
        <p className="mt-3 text-muted">
          A ${(deposit / 100).toFixed(2)} deposit holds your spot. Cancel at least {shop.refundWindowHours} hours ahead for a full refund; later cancellations and no-shows keep the deposit.
        </p>
      )}
      <BookingForm
        shopSlug={shop.slug} timezone={shop.timezone} depositCents={deposit}
        services={services.map(s => ({ id: s.id, name: s.name, durationMinutes: s.durationMinutes, priceCents: s.priceCents }))}
        staff={staff}
      />
    </>
  );
}
