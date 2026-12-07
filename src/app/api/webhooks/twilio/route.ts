import twilio from "twilio";
import { getDb } from "@/db/client";
import { liveProviders } from "@/lib/live-providers";
import { handleInbound } from "@/lib/engine";
import { env } from "@/lib/env";
import { errorResponse } from "@/lib/http";

const twiml = () => new Response("<Response></Response>", { headers: { "content-type": "text/xml" } });

// Twilio posts each incoming text here. The signature proves it came from
// Twilio; without a valid one nothing is processed.
export async function POST(request: Request) {
  try {
    const authToken = env.required("TWILIO_AUTH_TOKEN");
    const url = `${env.required("APP_URL").replace(/\/$/, "")}/api/webhooks/twilio`;
    const form = await request.formData();
    const params = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
    const signature = request.headers.get("x-twilio-signature") ?? "";
    if (!twilio.validateRequest(authToken, signature, url, params)) return new Response("Invalid signature", { status: 403 });
    if (!params.MessageSid || !params.From || !params.To) return new Response("Bad request", { status: 400 });
    await handleInbound(getDb(), liveProviders(), { from: params.From, to: params.To, body: params.Body ?? "", providerId: params.MessageSid });
    return twiml();
  } catch (error) {
    return errorResponse(error);
  }
}
