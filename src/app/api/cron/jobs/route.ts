import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/db/client";
import { liveProviders } from "@/lib/live-providers";
import { runDueJobs } from "@/lib/engine";
import { env } from "@/lib/env";
import { errorResponse } from "@/lib/http";

export const maxDuration = 60;

// Vercel Cron calls this every minute with `Authorization: Bearer $CRON_SECRET`.
export async function GET(request: Request) {
  try {
    const expected = Buffer.from(`Bearer ${env.required("CRON_SECRET")}`);
    const given = Buffer.from(request.headers.get("authorization") ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return new Response("Unauthorized", { status: 401 });
    const results = await runDueJobs(getDb(), liveProviders());
    return Response.json({ ran: results.length, results });
  } catch (error) {
    return errorResponse(error);
  }
}
