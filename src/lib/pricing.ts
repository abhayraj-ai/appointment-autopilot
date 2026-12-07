// Monthly plans by how many agents a business needs. Set the prices before
// launch; a null price shows "Price on your plan" instead of a number.
export const PLANS = [
  { name: "Scheduling", priceCad: null as number | null, agents: "1 agent", features: ["Text confirmations and reminders", "Waitlist auto-fill", "Stripe deposits", "Review requests"] },
  { name: "Front desk", priceCad: null as number | null, agents: "2 agents", features: ["Everything in Scheduling", "Morning briefing", "No-show follow-ups and rebook nudges", "Client notes shared by every agent"], popular: true },
  { name: "Full team", priceCad: null as number | null, agents: "3 agents", features: ["Everything in Front desk", "Weekly post drafts", "Monthly results report", "Priority support"] },
];
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL || null;
