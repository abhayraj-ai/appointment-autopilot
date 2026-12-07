import type { Metadata } from "next";
import Link from "next/link";
import { LeadForm } from "@/app/ui/lead-form";
import { BUSINESS_TYPES, PAINS } from "@/lib/writing";

export const metadata: Metadata = { title: "Get your free automation plan | Appointment Autopilot" };

export default function StartPage() {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-10">
      <Link href="/" className="text-sm font-semibold text-brand underline underline-offset-4">Appointment Autopilot</Link>
      <h1 className="mt-6 text-3xl font-semibold tracking-tight sm:text-4xl">Get your free automation plan</h1>
      <p className="mt-3 text-muted">Five minutes of questions. You&apos;ll see a plan for your business right away: which agents you need, what each one does, and what&apos;s running by month 3, 6 and 9.</p>
      <LeadForm businessTypes={[...BUSINESS_TYPES]} pains={[...PAINS]} />
    </main>
  );
}
