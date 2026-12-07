import Link from "next/link";
import { PLANS } from "@/lib/pricing";

const pains = [
  { title: "No-shows", body: "An empty chair is lost money you can't get back, and chasing confirmations by text eats your breaks." },
  { title: "Gaps nobody fills", body: "Someone cancels at 10 a.m.; three people would have taken the slot, but nobody told them." },
  { title: "Clients drift away", body: "Regulars mean to rebook and forget. You only notice months later." },
  { title: "Marketing after hours", body: "Posts and reviews matter, but after a full day of work the last thing you want is to write captions." },
];

const agents = [
  { name: "Scheduling", lines: ["Confirms every booking 24 hours ahead and reminds 2 hours before", "Releases ghosted slots and fills them from your waitlist", "Takes deposits to your own Stripe; keeps them on no-shows", "Texts regulars when they're due to rebook"] },
  { name: "Operations", lines: ["Sends you a morning briefing of the day", "Follows up the day after a no-show", "Remembers each client's preferences", "Forwards anything it can't answer to you"] },
  { name: "Marketing", lines: ["Asks every client for a Google review", "Drafts three posts a week for you to approve", "Promotes open slots when the week is quiet"] },
];

const faqs = [
  { q: "Do I need to change how clients book?", a: "Clients book on a simple page with your services and barbers, and you share the link on Instagram and Google. Connections to existing booking tools are on the way." },
  { q: "Will clients be annoyed by texts?", a: "Each booking gets a confirmation and a reminder, sent outside quiet hours. Anyone can reply STOP, and it takes effect immediately." },
  { q: "Who controls the money?", a: "Deposits are paid into your own Stripe account. Early cancellations are refunded automatically; no-shows and late cancellations keep the deposit." },
  { q: "Is the AI going to say something weird to my clients?", a: "Texts come from fixed templates you approve. AI only reads replies, and anything unclear is forwarded to you instead of being acted on." },
  { q: "What does setup involve?", a: "A 15-minute call about your hours, services and policies. We set everything up remotely; you approve the wording and share your link." },
];

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-5xl px-5 py-8 sm:py-12">
      <header className="flex items-center justify-between gap-4">
        <span className="font-semibold tracking-tight">Appointment Autopilot</span>
        <nav className="flex items-center gap-5 text-sm font-semibold">
          <a href="#how" className="hidden sm:inline">How it works</a>
          <a href="#pricing" className="hidden sm:inline">Pricing</a>
          <Link href="/dashboard" className="text-muted">Sign in</Link>
        </nav>
      </header>

      <section className="mt-14 grid gap-10 lg:grid-cols-[1.4fr_1fr] lg:items-end">
        <div>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-6xl">Fewer no-shows. Fuller weeks. No extra work.</h1>
          <p className="mt-6 max-w-xl text-lg text-muted">Text confirmations, waitlist refills, deposits, rebook reminders and review requests run on their own, so you can stay focused on the client in your chair.</p>
          <p className="mt-8 flex flex-wrap gap-3">
            <Link href="/start" className="btn btn-primary">Get your free plan</Link>
            <Link href="/book/demo-barbers" className="btn btn-ghost">Try a booking page</Link>
          </p>
        </div>
        <figure className="card p-6">
          <p className="text-sm font-semibold text-muted">First install: a barbershop</p>
          <p className="mt-3 text-5xl font-semibold tracking-tight">10–12 → 2</p>
          <p className="mt-1 text-muted">no-shows a month</p>
          <figcaption className="mt-4 border-t border-line pt-4 text-sm text-muted">About $400–600 a month back in the chair. It paid for itself in the first week.</figcaption>
        </figure>
      </section>

      <section aria-labelledby="pains" className="mt-20">
        <h2 id="pains" className="text-2xl font-semibold tracking-tight sm:text-3xl">You didn&apos;t open a shop to answer texts all day</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {pains.map(p => <article key={p.title} className="card p-5"><h3 className="font-semibold">{p.title}</h3><p className="mt-1 text-muted">{p.body}</p></article>)}
        </div>
      </section>

      <section aria-labelledby="agents" className="mt-20">
        <h2 id="agents" className="text-2xl font-semibold tracking-tight sm:text-3xl">Three agents, one shared memory</h2>
        <p className="mt-2 max-w-2xl text-muted">Each agent handles one part of the front desk. They share what they learn about your clients, so a preference mentioned once shows up in tomorrow&apos;s briefing and next month&apos;s rebook text.</p>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {agents.map(a => (
            <article key={a.name} className="card p-5">
              <h3 className="text-lg font-semibold">{a.name}</h3>
              <ul className="mt-3 space-y-2 text-muted">{a.lines.map(l => <li key={l} className="flex gap-2"><span aria-hidden className="text-brand">✓</span>{l}</li>)}</ul>
            </article>
          ))}
        </div>
      </section>

      <section id="how" aria-labelledby="how-h" className="mt-20">
        <h2 id="how-h" className="text-2xl font-semibold tracking-tight sm:text-3xl">How it works</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            ["Tell us about your business", "Five minutes of questions about your bookings, no-shows and what eats your time."],
            ["See your plan right away", "Which agents you need, what each does, and what's running by month 3, 6 and 9."],
            ["We set it up", "Remote setup with no setup fee. You approve the wording and share your booking link."],
          ].map(([title, body], i) => (
            <li key={title} className="card p-5"><span className="text-sm font-semibold text-brand">Step {i + 1}</span><h3 className="mt-1 font-semibold">{title}</h3><p className="mt-1 text-muted">{body}</p></li>
          ))}
        </ol>
      </section>

      <section id="pricing" aria-labelledby="pricing-h" className="mt-20">
        <h2 id="pricing-h" className="text-2xl font-semibold tracking-tight sm:text-3xl">Monthly, by the agents you need</h2>
        <p className="mt-2 text-muted">No setup fee. Texts, hosting and support included. Cancel any time.</p>
        <div className="mt-6 grid gap-4 md:grid-cols-3">
          {PLANS.map(plan => (
            <article key={plan.name} className={`card p-6 ${plan.popular ? "ring-2 ring-brand" : ""}`}>
              <h3 className="font-semibold">{plan.name}{plan.popular && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs text-white">Most shops</span>}</h3>
              <p className="mt-2 text-3xl font-semibold">{plan.priceCad != null ? <>${plan.priceCad}<span className="text-base font-normal text-muted"> CAD/month</span></> : <span className="text-lg">Price on your plan</span>}</p>
              <p className="text-sm text-muted">{plan.agents}</p>
              <ul className="mt-4 space-y-2 text-sm">{plan.features.map(f => <li key={f} className="flex gap-2"><span aria-hidden className="text-brand">✓</span>{f}</li>)}</ul>
              <Link href="/start" className={`btn mt-6 w-full ${plan.popular ? "btn-primary" : "btn-ghost"}`}>Get your free plan</Link>
            </article>
          ))}
        </div>
      </section>

      <section aria-labelledby="faq" className="mt-20">
        <h2 id="faq" className="text-2xl font-semibold tracking-tight sm:text-3xl">Questions</h2>
        <div className="mt-6 divide-y divide-line card">
          {faqs.map(f => (
            <details key={f.q} className="group p-5">
              <summary className="cursor-pointer list-none font-semibold">{f.q}</summary>
              <p className="mt-2 text-muted">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mt-20 card p-8 text-center">
        <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">See what it would do for your business</h2>
        <p className="mx-auto mt-2 max-w-xl text-muted">Answer a few questions and get your plan on the spot. Free, no call required.</p>
        <Link href="/start" className="btn btn-primary mt-6">Get your free plan</Link>
      </section>

      <footer className="mt-16 text-sm text-muted">Built in Toronto for shops in Canada. Clients can reply STOP to any text to opt out.</footer>
    </main>
  );
}
