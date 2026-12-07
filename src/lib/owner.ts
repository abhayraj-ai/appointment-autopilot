import "server-only";
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";

export const clerkConfigured = () => !!(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);

// The signed-in owner's user id, or null. Never trusts anything from the browser.
export async function ownerUserId(): Promise<string | null> {
  if (!clerkConfigured()) return null;
  const { auth } = await import("@clerk/nextjs/server");
  const { userId } = await auth();
  return userId ?? null;
}

export async function ownerShops() {
  const userId = await ownerUserId();
  if (!userId) return { userId: null, shops: [] as (typeof t.shops.$inferSelect)[] };
  const shops = await getDb().select().from(t.shops).where(eq(t.shops.ownerUserId, userId));
  return { userId, shops };
}
