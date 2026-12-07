import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

// Works for both postgres-js (production) and PGlite (tests).
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Shop = typeof schema.shops.$inferSelect;
export type Booking = typeof schema.bookings.$inferSelect;
export type Customer = typeof schema.customers.$inferSelect;
