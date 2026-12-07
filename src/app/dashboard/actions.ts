"use server";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import * as t from "@/db/schema";
import { ownerUserId } from "@/lib/owner";
import { remember } from "@/lib/agents";

// Every action re-checks that the signed-in user owns the shop the row belongs to.
async function ownedShop(shopId: string) {
  const userId = await ownerUserId();
  if (!userId) throw new Error("Sign in required");
  const [shop] = await getDb().select().from(t.shops).where(and(eq(t.shops.id, shopId), eq(t.shops.ownerUserId, userId)));
  if (!shop) throw new Error("Not found");
  return shop;
}

export async function setPostStatus(form: FormData) {
  const postId = String(form.get("postId") ?? ""), status = String(form.get("status") ?? "");
  if (status !== "approved" && status !== "dismissed") return;
  const db = getDb();
  const [post] = await db.select().from(t.posts).where(eq(t.posts.id, postId));
  if (!post) return;
  await ownedShop(post.shopId);
  const body = String(form.get("body") ?? post.body).trim().slice(0, 2200) || post.body;
  await db.update(t.posts).set({ status, body, approvedAt: status === "approved" ? new Date() : null }).where(eq(t.posts.id, postId));
  revalidatePath("/dashboard");
}

export async function addNote(form: FormData) {
  const shopId = String(form.get("shopId") ?? ""), customerId = String(form.get("customerId") ?? ""), text = String(form.get("text") ?? "");
  const shop = await ownedShop(shopId);
  const db = getDb();
  if (customerId) {
    const [c] = await db.select({ id: t.customers.id }).from(t.customers).where(and(eq(t.customers.id, customerId), eq(t.customers.shopId, shop.id)));
    if (!c) return;
  }
  await remember(db, shop.id, customerId || null, text, "owner");
  revalidatePath("/dashboard");
}
