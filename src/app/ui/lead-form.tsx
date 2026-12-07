"use client";
import { useState } from "react";

const VOLUME = ["Under 20", "20–50", "50–100", "100+"], NOSHOWS = ["0–2", "3–5", "6–10", "More than 10", "Not sure"];

function Choice({ name, options, value, onChange, legend }: { name: string; options: string[]; value: string; onChange: (v: string) => void; legend: string }) {
  return (
    <fieldset className="min-w-0">
      <legend className="label">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(o => (
          <label key={o} className={`btn cursor-pointer ${value === o ? "btn-primary" : "btn-ghost"}`}>
            <input type="radio" name={name} value={o} checked={value === o} onChange={() => onChange(o)} className="sr-only" />{o}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function LeadForm({ businessTypes, pains }: { businessTypes: string[]; pains: string[] }) {
  const [f, setF] = useState({ businessName: "", businessType: "", contactName: "", email: "", phone: "", appointmentsPerWeek: "", noShowsPerMonth: "", bookingTool: "", idealDay: "" });
  const [picked, setPicked] = useState<string[]>([]);
  const [consent, setConsent] = useState(false);
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false });
  const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }));
  const ready = f.businessName && f.businessType && f.contactName && f.email && f.appointmentsPerWeek && f.noShowsPerMonth && picked.length && consent;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ busy: true });
    const res = await fetch("/api/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...f, pains: picked, contactConsent: consent }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setState({ busy: false, error: data?.error?.message ?? "Something went wrong. Please try again." }); return; }
    window.location.assign(data.next);
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-7">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Business name</span><input className="field" value={f.businessName} onChange={e => set("businessName")(e.target.value)} required /></label>
        <label className="block"><span className="label">Type of business</span>
          <select className="field" value={f.businessType} onChange={e => set("businessType")(e.target.value)} required>
            <option value="" disabled>Choose one</option>{businessTypes.map(b => <option key={b}>{b}</option>)}
          </select>
        </label>
      </div>
      <Choice name="volume" legend="Appointments per week" options={VOLUME} value={f.appointmentsPerWeek} onChange={set("appointmentsPerWeek")} />
      <Choice name="noshows" legend="No-shows per month" options={NOSHOWS} value={f.noShowsPerMonth} onChange={set("noShowsPerMonth")} />
      <fieldset className="min-w-0">
        <legend className="label">What eats your time or money? Pick all that apply.</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {pains.map(p => (
            <label key={p} className="card flex cursor-pointer items-center gap-3 px-4 py-3">
              <input type="checkbox" className="size-5" checked={picked.includes(p)} onChange={e => setPicked(x => e.target.checked ? [...x, p] : x.filter(y => y !== p))} />{p}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="block"><span className="label">How do clients book today? <span className="font-normal text-muted">(optional)</span></span><input className="field" value={f.bookingTool} onChange={e => set("bookingTool")(e.target.value)} placeholder="Instagram DMs, Square, phone calls…" /></label>
      <label className="block"><span className="label">What would your ideal week look like? <span className="font-normal text-muted">(optional)</span></span><textarea className="field" rows={3} value={f.idealDay} onChange={e => set("idealDay")(e.target.value)} maxLength={600} /></label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="label">Your name</span><input className="field" value={f.contactName} onChange={e => set("contactName")(e.target.value)} autoComplete="name" required /></label>
        <label className="block"><span className="label">Email</span><input className="field" type="email" value={f.email} onChange={e => set("email")(e.target.value)} autoComplete="email" required /></label>
      </div>
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" className="mt-1 size-5" checked={consent} onChange={e => setConsent(e.target.checked)} />
        <span>You can email me about my plan. No newsletters; I can ask you to delete my answers any time.</span>
      </label>
      <div aria-live="polite">{state.error && <p className="text-warn">{state.error}</p>}</div>
      <button className="btn btn-primary" disabled={!ready || state.busy}>{state.busy ? "Writing your plan…" : "See my plan"}</button>
    </form>
  );
}
