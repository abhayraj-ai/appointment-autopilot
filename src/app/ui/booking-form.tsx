"use client";
import { useEffect, useMemo, useState } from "react";

type Service = { id: string; name: string; durationMinutes: number; priceCents: number };
type Staff = { id: string; name: string };

const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;

function localDate(offsetDays: number, timezone: string) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export function BookingForm({ shopSlug, timezone, depositCents, services, staff }: { shopSlug: string; timezone: string; depositCents: number; services: Service[]; staff: Staff[] }) {
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const [staffId, setStaffId] = useState(staff[0]?.id ?? "");
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => localDate(i, timezone)), [timezone]);
  const [date, setDate] = useState(days[0]);
  const query = `date=${date}&serviceId=${serviceId}&staffId=${staffId}`;
  // Results and the chosen time belong to one query; changing day, service or
  // barber shows "checking" and clears the choice without extra renders.
  const [result, setResult] = useState<{ query: string; slots: string[] } | null>(null);
  const [picked, setPicked] = useState<{ query: string; slot: string } | null>(null);
  const slots = result?.query === query ? result.slots : null;
  const slot = picked?.query === query ? picked.slot : null;
  const setSlot = (s: string) => setPicked({ query, slot: s });
  const [name, setName] = useState(""), [phone, setPhone] = useState(""), [consent, setConsent] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "error" | "done"; message?: string }>({ kind: "idle" });

  useEffect(() => {
    let live = true;
    fetch(`/api/shops/${shopSlug}/slots?${query}`)
      .then(r => r.json()).then(d => { if (live) setResult({ query, slots: d.slots ?? [] }); })
      .catch(() => { if (live) setResult({ query, slots: [] }); });
    return () => { live = false; };
  }, [shopSlug, query]);

  const fmtDay = (d: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }).format(new Date(`${d}T12:00:00Z`));
  const fmtTime = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));

  async function submit(kind: "book" | "waitlist") {
    setStatus({ kind: "busy" });
    const body = kind === "book"
      ? { shopSlug, serviceId, staffId, startsAt: slot, name, phone, consent }
      : { shopSlug, serviceId, staffId, name, phone, consent, date };
    const res = await fetch(kind === "book" ? "/api/bookings" : "/api/waitlist", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setStatus({ kind: "error", message: data?.error?.message ?? "Something went wrong. Please try again." }); return; }
    if (kind === "book") window.location.assign(data.next);
    else setStatus({ kind: "done", message: "You're on the waitlist for that day. We'll text you if a spot opens." });
  }

  const ready = !!(name.trim() && phone.trim() && consent);
  return (
    <form className="mt-8 space-y-6" onSubmit={e => { e.preventDefault(); if (slot) submit("book"); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Service</span>
          <select className="field" value={serviceId} onChange={e => setServiceId(e.target.value)}>
            {services.map(s => <option key={s.id} value={s.id}>{s.name} · {s.durationMinutes} min · {money(s.priceCents)}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">With</span>
          <select className="field" value={staffId} onChange={e => setStaffId(e.target.value)}>
            {staff.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="min-w-0">
        <legend className="label">Day</legend>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {days.map(d => (
            <button type="button" key={d} onClick={() => setDate(d)} aria-pressed={d === date}
              className={`btn shrink-0 ${d === date ? "btn-primary" : "btn-ghost"}`}>{fmtDay(d)}</button>
          ))}
        </div>
      </fieldset>

      <fieldset className="min-w-0">
        <legend className="label">Time</legend>
        {slots === null ? <p className="text-muted">Checking times…</p> : slots.length === 0 ? (
          <p className="text-muted">No open times that day. Join the waitlist below and we&apos;ll text you if a spot opens.</p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {slots.map(s => (
              <button type="button" key={s} onClick={() => setSlot(s)} aria-pressed={s === slot}
                className={`btn ${s === slot ? "btn-primary" : "btn-ghost"}`}>{fmtTime(s)}</button>
            ))}
          </div>
        )}
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Your name</span><input className="field" value={name} onChange={e => setName(e.target.value)} autoComplete="name" required /></label>
        <label className="block"><span className="label">Mobile number</span><input className="field" value={phone} onChange={e => setPhone(e.target.value)} type="tel" autoComplete="tel" inputMode="tel" placeholder="416 555 0123" required /></label>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1 size-5" checked={consent} onChange={e => setConsent(e.target.checked)} />
        <span>Text me about this appointment (confirmations, reminders and openings). Reply STOP any time to opt out. Message and data rates may apply.</span>
      </label>

      <div aria-live="polite">{status.message && <p className={status.kind === "error" ? "text-warn" : "text-good"}>{status.message}</p>}</div>
      <div className="flex flex-wrap gap-3">
        <button type="submit" className="btn btn-primary" disabled={!slot || !ready || status.kind === "busy"}>
          {depositCents ? `Book and pay ${money(depositCents)} deposit` : "Book"}
        </button>
        <button type="button" className="btn btn-ghost" disabled={!ready || status.kind === "busy"} onClick={() => submit("waitlist")}>Join waitlist for this day</button>
      </div>
    </form>
  );
}
