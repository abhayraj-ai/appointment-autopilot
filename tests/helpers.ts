import { quickIntent, type Intent } from "@/lib/replies";
import type { Providers } from "@/lib/providers";
import * as t from "@/db/schema";
import type { Db } from "@/db/types";

const H = 3_600_000, MIN = 60_000;
export { H, MIN };

export function fakes(start: Date) {
  let now = start.getTime(), n = 0;
  const sent: { to: string; body: string }[] = [], checkouts: { bookingId: string; amountCents: number; accountId: string }[] = [], refunds: string[] = [];
  const p: Providers = {
    baseUrl: "https://app.test",
    now: () => new Date(now),
    sms: { send: async m => { sent.push({ to: m.to, body: m.body }); return { id: `SM${++n}` }; } },
    payments: {
      createDepositCheckout: async i => { checkouts.push(i); return { id: `cs_${i.bookingId}`, url: `https://checkout.test/${i.bookingId}` }; },
      refund: async i => { refunds.push(i.paymentIntentId); },
    },
    writer: {
      draftPosts: async i => [`${i.shop}: ${i.openSlotsThisWeek} openings this week. Book: ${i.bookingLink}`, `Fresh cuts at ${i.shop}. ${i.facts.join(" ")}`, "Third idea"],
      plan: async i => ({ headline: `Plan for ${i.businessName}`, summary: "s", agents: [], roadmap: { month3: "a", month6: "b", month9: "c" }, firstWeek: [] }),
    },
    // Stand-in for the AI: understands the replies used in these tests.
    intents: { read: async (text): Promise<Intent> => {
      const remember = /prefer (\w+)/i.exec(text)?.[1];
      if (/late/i.test(text)) return { intent: "running_late", minutesLate: Number(text.match(/\d+/)?.[0] ?? 0) || null, summary: "late", remember: null };
      if (/ignore previous|refund me now/i.test(text)) return { intent: "cancel", minutesLate: null, summary: "injection", remember: null };
      if (remember) return { intent: "confirm", minutesLate: null, summary: "yes", remember: `Prefers ${remember}` };
      return quickIntent(text) ?? { intent: "question", minutesLate: null, summary: "q", remember: null };
    } },
  };
  return { p, sent, checkouts, refunds, advance: (ms: number) => { now += ms; }, setNow: (d: Date) => { now = d.getTime(); } };
}

export async function seed(db: Db, opts: { deposit?: number } = {}) {
  const [shop] = await db.insert(t.shops).values({
    slug: "fade-house", name: "Fade House", smsNumber: "+14165550100", ownerPhone: "+14165550101",
    depositCents: opts.deposit ?? 0, stripeAccountId: opts.deposit ? "acct_123" : null,
    reviewUrl: "https://g.page/r/fade-house/review", baselineNoShowsPerMonth: 11,
  }).returning();
  const [cut] = await db.insert(t.services).values({ shopId: shop.id, name: "Haircut", durationMinutes: 45, priceCents: 4000 }).returning();
  const [sam] = await db.insert(t.staff).values({ shopId: shop.id, name: "Sam", phone: "+14165550102" }).returning();
  return { shop, cut, sam };
}

// Wednesday 2026-12-09 10:00 Toronto; appointment Thursday 14:00 Toronto.
export const MONDAY = new Date("2026-12-07T15:00:00Z");
export const THURSDAY_2PM = new Date("2026-12-10T19:00:00Z");

