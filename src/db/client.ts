import "server-only";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";
import type { Db } from "./types";
import { env } from "@/lib/env";

let db: Db | null = null;

// Supabase pooler (transaction mode) does not support prepared statements.
export function getDb(): Db {
  if (!db) db = drizzle(postgres(env.required("DATABASE_URL"), { prepare: false, max: 5 }), { schema }) as unknown as Db;
  return db;
}
