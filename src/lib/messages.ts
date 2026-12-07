// Text message wording. Short, names the shop, and every automated message
// carries the opt-out line (CASL expects an unsubscribe mechanism).
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";

export type Ctx = { shop: string; timezone: string; customer: string; service: string; startsAt: Date; staff?: string; link?: string };

const when = (c: Ctx) => format(new TZDate(c.startsAt, c.timezone), "EEE MMM d 'at' h:mm a");
const first = (name: string) => name.trim().split(/\s+/)[0] || "there";
export const OPT_OUT = "Reply STOP to opt out.";

export const sms = {
  booked: (c: Ctx) => `${c.shop}: ${first(c.customer)}, you're booked for ${c.service} ${when(c)}. We'll text a reminder. ${OPT_OUT}`,
  depositLink: (c: Ctx) => `${c.shop}: to hold ${c.service} ${when(c)}, pay the deposit here: ${c.link}`,
  confirm: (c: Ctx) => `${c.shop}: reminder, ${c.service} ${when(c)}${c.staff ? ` with ${c.staff}` : ""}. Reply YES to confirm, R to reschedule or C to cancel. ${OPT_OUT}`,
  reminder: (c: Ctx) => `${c.shop}: see you at ${format(new TZDate(c.startsAt, c.timezone), "h:mm a")} today for ${c.service}. Running late? Just reply.`,
  lastChance: (c: Ctx, minutes: number) => `${c.shop}: we haven't heard back about ${when(c)}. Reply YES in the next ${minutes} min to keep your spot, or it goes to the waitlist.`,
  released: (c: Ctx) => `${c.shop}: we released your ${when(c)} spot since we didn't hear back. Book again anytime: ${c.link}`,
  confirmed: (c: Ctx) => `${c.shop}: confirmed, see you ${when(c)}.`,
  cancelled: (c: Ctx, refund: boolean, deposit: boolean) => `${c.shop}: your ${when(c)} booking is cancelled.${deposit ? (refund ? " Your deposit will be refunded." : " The deposit is kept per our late-cancellation policy.") : ""} Book again: ${c.link}`,
  reschedule: (c: Ctx) => `${c.shop}: no problem. Pick a new time here and we'll free up your current spot: ${c.link}`,
  lateNoted: (c: Ctx) => `${c.shop}: thanks for the heads-up, we've let ${c.staff ?? "the team"} know.`,
  forwarded: (c: Ctx) => `${c.shop}: thanks, we've passed your message to the shop. They'll get back to you.`,
  offer: (c: Ctx, holdMinutes: number) => `${c.shop}: a spot opened up: ${c.service} ${when(c)}. Reply YES in ${holdMinutes} min to take it. ${OPT_OUT}`,
  offerTaken: (c: Ctx) => `${c.shop}: sorry, that spot has been filled. You're still on the waitlist.`,
  review: (c: Ctx) => `${c.shop}: thanks for coming in, ${first(c.customer)}! If you have a minute, a review helps a lot: ${c.link} Anything we could do better? Just reply.`,
  staffNoShowCheck: (c: Ctx) => `${c.shop}: did ${c.customer} make their ${format(new TZDate(c.startsAt, c.timezone), "h:mm a")} ${c.service}? If they DIDN'T show, tap: ${c.link}`,
  staffLate: (c: Ctx, minutes: number | null) => `${c.shop}: ${c.customer} (${format(new TZDate(c.startsAt, c.timezone), "h:mm a")}) is running late${minutes ? ` about ${minutes} min` : ""}.`,
  ownerForward: (c: Ctx, text: string) => `${c.shop}: message from ${c.customer}: "${text.slice(0, 300)}"`,
  stopped: (shop: string) => `${shop}: you're unsubscribed and won't get more texts. Reply START to resubscribe.`,
  help: (shop: string) => `${shop}: appointment texts. Reply STOP to opt out. Msg & data rates may apply.`,
  restarted: (shop: string) => `${shop}: you're subscribed to appointment texts again. ${OPT_OUT}`,
};
