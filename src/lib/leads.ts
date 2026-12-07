import { randomBytes } from "node:crypto";
import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import * as t from "@/db/schema";
import type { Db } from "@/db/types";
import type { Plan, Providers } from "./providers";
import { BUSINESS_TYPES, PAINS, planSchema, templatePlan } from "./writing";

export const leadInput = z.object({
  businessName: z.string().trim().min(1).max(80),
  businessType: z.enum(BUSINESS_TYPES),
  contactName: z.string().trim().min(1).max(80),
  email: z.email().max(120),
  phone: z.string().trim().max(25).optional().default(""),
  appointmentsPerWeek: z.enum(["Under 20", "20–50", "50–100", "100+"]),
  noShowsPerMonth: z.enum(["0–2", "3–5", "6–10", "More than 10", "Not sure"]),
  bookingTool: z.string().trim().max(80).optional().default(""),
  pains: z.array(z.enum(PAINS)).min(1).max(PAINS.length),
  idealDay: z.string().trim().max(600).optional().default(""),
  contactConsent: z.literal(true),
});
export type LeadInput = z.infer<typeof leadInput>;

export class LeadLimitError extends Error {}

// Saves the answers and builds the plan right away. The AI writes it; if the
// AI fails or returns something off-schema, the template plan is used.
export async function createLead(db: Db, p: Providers, input: LeadInput) {
  const since = new Date(p.now().getTime() - 86_400_000);
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(t.leads).where(and(eq(t.leads.email, input.email.toLowerCase()), gte(t.leads.createdAt, since)));
  if (n >= 3) throw new LeadLimitError("You've already requested plans today. Check your earlier plan links.");
  // Global cap so the AI bill can't be run up with throwaway emails.
  const [{ recent }] = await db.select({ recent: sql<number>`count(*)::int` }).from(t.leads).where(gte(t.leads.createdAt, new Date(p.now().getTime() - 3_600_000)));
  if (recent >= 30) throw new LeadLimitError("We're getting a lot of requests right now. Please try again in an hour.");
  const { businessName, businessType, contactName, email, phone, contactConsent, ...answers } = input;
  let plan: Plan, planSource: "ai" | "template" = "ai";
  try { plan = planSchema.parse(await p.writer.plan({ businessName, businessType, answers })); }
  catch { plan = templatePlan({ businessName, businessType, answers }); planSource = "template"; }
  const [lead] = await db.insert(t.leads).values({
    token: randomBytes(18).toString("base64url"), businessName, businessType, contactName, email: email.toLowerCase(), phone: phone || null,
    answers, plan, planSource, contactConsent,
  }).returning();
  return lead;
}
