import { Suspense } from "react";
import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";
import { desc } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { ownerUserId } from "@/lib/owner";

// Free-plan requests, visible only to the installer accounts in INSTALLER_USER_IDS.
export default function LeadsPage() {
  return <main className="mx-auto w-full max-w-5xl px-5 py-10"><Suspense fallback={<p className="text-muted">Loading…</p>}><Leads /></Suspense></main>;
}

async function Leads() {
  await connection();
  const userId = await ownerUserId();
  if (!userId) redirect("/sign-in");
  const installers = (process.env.INSTALLER_USER_IDS ?? "").split(",").map(s => s.trim()).filter(Boolean);
  if (!installers.includes(userId)) notFound();
  const leads = await getDb().select().from(t.leads).orderBy(desc(t.leads.createdAt)).limit(100);
  return (
    <>
      <h1 className="text-3xl font-semibold tracking-tight">Free-plan requests</h1>
      <p className="mt-1 text-muted">{leads.length} most recent. Reply within one business day; the plan page promises it.</p>
      <ul className="mt-6 space-y-3">
        {leads.map(l => {
          const a = l.answers as Record<string, unknown>;
          return (
            <li key={l.id} className="card p-4">
              <p className="font-semibold">{l.businessName} <span className="font-normal text-muted">· {l.businessType} · {l.createdAt.toLocaleDateString("en-CA")}</span></p>
              <p className="text-sm">{l.contactName} · <a className="underline" href={`mailto:${l.email}`}>{l.email}</a>{l.phone ? ` · ${l.phone}` : ""}</p>
              <p className="mt-1 text-sm text-muted">{String(a.appointmentsPerWeek)} appointments/week · {String(a.noShowsPerMonth)} no-shows/month · {(a.pains as string[] | undefined)?.join(", ")}</p>
              <a className="mt-2 inline-block text-sm font-semibold text-brand underline" href={`/plan/${l.token}`}>View their plan</a>
            </li>
          );
        })}
      </ul>
    </>
  );
}
