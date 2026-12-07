import Link from "next/link";

const steps = [
  { title: "Confirms every booking", body: "A text 24 hours before asks them to reply YES. A second text 2 hours before. Replies like “running 10 late” go straight to the barber." },
  { title: "Refills ghosted slots", body: "No reply by the deadline? One last text, then the spot goes to the next person on the waitlist, who claims it by replying YES." },
  { title: "Takes deposits", body: "Clients pay a deposit when they book, straight to the shop’s Stripe. Cancel early, it’s refunded. No-show, the shop keeps it." },
  { title: "Asks for reviews", body: "After every visit, a short thank-you with the shop’s Google review link. Every client is asked, as Google’s rules require." },
];

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-5xl px-5 py-10 sm:py-16">
      <header className="flex items-center justify-between">
        <span className="font-semibold tracking-tight">Appointment Autopilot</span>
        <Link href="/dashboard" className="text-sm font-semibold text-brand underline underline-offset-4">Owner sign in</Link>
      </header>
      <section className="mt-14 max-w-3xl">
        <h1 className="text-4xl font-semibold leading-[1.1] tracking-tight sm:text-6xl">Fewer empty chairs. No extra work.</h1>
        <p className="mt-6 max-w-2xl text-lg text-muted">
          One barbershop went from 10–12 no-shows a month to 2 after switching this on. Confirmations, reminders, waitlist refills,
          deposits and review requests all run by text, and the owner doesn’t touch any of it.
        </p>
        <p className="mt-8 flex flex-wrap gap-3">
          <Link href="/book/demo-barbers" className="btn btn-primary">See a booking page</Link>
        </p>
      </section>
      <section aria-label="What it does" className="mt-16 grid gap-4 sm:grid-cols-2">
        {steps.map(s => (
          <article key={s.title} className="card p-6">
            <h2 className="text-lg font-semibold">{s.title}</h2>
            <p className="mt-2 text-muted">{s.body}</p>
          </article>
        ))}
      </section>
      <section className="mt-16 card p-6 sm:p-8">
        <h2 className="text-2xl font-semibold tracking-tight">Simple monthly pricing</h2>
        <p className="mt-2 max-w-2xl text-muted">No setup fee. One monthly price per shop covers texts, hosting and support. Cancel any time. Deposits go straight to your own Stripe account.</p>
      </section>
      <footer className="mt-16 text-sm text-muted">Built for shops in Canada. Clients can reply STOP to any text to opt out.</footer>
    </main>
  );
}
