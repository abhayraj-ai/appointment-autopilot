import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import type { Plan } from "@/lib/providers";
import { CONTACT_EMAIL } from "@/lib/pricing";

export const metadata = { title: "Your automation plan | Appointment Autopilot", robots: { index: false } };

export default function PlanPage({ params }: PageProps<"/plan/[token]">) {
  return (
    <main className="mx-auto w-full max-w-3xl px-5 py-10">
      <Suspense fallback={<p className="text-muted">Loading your plan…</p>}><PlanView params={params} /></Suspense>
    </main>
  );
}

async function PlanView({ params }: Pick<PageProps<"/plan/[token]">, "params">) {
  await connection();
  const { token } = await params;
  const [lead] = await getDb().select().from(t.leads).where(eq(t.leads.token, token));
  if (!lead?.plan) notFound();
  const plan = lead.plan as unknown as Plan;
  return (
    <>
      <Link href="/" className="text-sm font-semibold text-brand underline underline-offset-4">Appointment Autopilot</Link>
      <p className="mt-6 text-sm font-semibold text-muted">Automation plan for {lead.businessName}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight sm:text-4xl">{plan.headline}</h1>
      <p className="mt-4 text-lg text-muted">{plan.summary}</p>

      <h2 className="mt-10 text-xl font-semibold">Your agents</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {plan.agents.map(a => (
          <article key={a.name} className="card p-5">
            <h3 className="font-semibold">{a.name}</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">{a.does.map(d => <li key={d}>{d}</li>)}</ul>
            <p className="mt-3 text-sm"><span className="font-semibold">What changes: </span>{a.outcome}</p>
          </article>
        ))}
      </div>

      <h2 className="mt-10 text-xl font-semibold">Roadmap</h2>
      <ol className="mt-4 space-y-3">
        {([["Month 3", plan.roadmap.month3], ["Month 6", plan.roadmap.month6], ["Month 9", plan.roadmap.month9]] as const).map(([k, v]) => (
          <li key={k} className="card flex gap-4 p-4"><span className="w-20 shrink-0 font-semibold">{k}</span><span className="text-muted">{v}</span></li>
        ))}
      </ol>

      <h2 className="mt-10 text-xl font-semibold">Your first week</h2>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-muted">{plan.firstWeek.map(s => <li key={s}>{s}</li>)}</ol>

      <div className="mt-10 card p-6">
        <h2 className="text-xl font-semibold">Want this running for {lead.businessName}?</h2>
        <p className="mt-2 text-muted">Setup is done for you, remotely, with no setup fee. You pay monthly and can cancel any time.</p>
        {CONTACT_EMAIL ? (
          <a className="btn btn-primary mt-4" href={`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(`Set up ${lead.businessName}`)}`}>Email us to get started</a>
        ) : <p className="mt-4 font-semibold">We&apos;ll email you at {lead.email} within one business day.</p>}
      </div>
    </>
  );
}
