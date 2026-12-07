import { getDb } from "@/db/client";
import { liveProviders } from "@/lib/live-providers";
import { createLead, LeadLimitError, leadInput } from "@/lib/leads";
import { errorResponse } from "@/lib/http";

export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const parsed = leadInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return Response.json({ error: { code: "INVALID", message: "Please answer the required questions." } }, { status: 400 });
    const lead = await createLead(getDb(), liveProviders(), parsed.data);
    return Response.json({ next: `/plan/${lead.token}` });
  } catch (error) {
    if (error instanceof LeadLimitError) return Response.json({ error: { code: "LIMIT", message: error.message } }, { status: 429 });
    return errorResponse(error);
  }
}
