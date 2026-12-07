import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const configured = !!(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY);

// Clerk runs only on owner routes and only when configured. Public booking
// pages and webhooks never depend on it.
export default configured ? clerkMiddleware() : () => NextResponse.next();

export const config = { matcher: ["/dashboard/:path*", "/sign-in/:path*", "/api/owner/:path*"] };
