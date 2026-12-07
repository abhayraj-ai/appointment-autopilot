import "server-only";
import { BookingError } from "./engine";
import { ConfigError } from "./env";

export function errorResponse(error: unknown) {
  if (error instanceof BookingError) return Response.json({ error: { code: error.code, message: error.message } }, { status: error.code === "SLOT_TAKEN" ? 409 : error.code === "SHOP_NOT_FOUND" ? 404 : 400 });
  if (error instanceof ConfigError) {
    console.error(error.message);
    return Response.json({ error: { code: "NOT_CONFIGURED", message: "This feature isn't set up yet." } }, { status: 503 });
  }
  console.error(error);
  return Response.json({ error: { code: "INTERNAL", message: "Something went wrong. Please try again." } }, { status: 500 });
}
