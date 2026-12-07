import { ClerkProvider } from "@clerk/nextjs";
import { clerkConfigured } from "@/lib/owner";

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  if (!clerkConfigured()) {
    return (
      <main className="mx-auto max-w-xl px-5 py-16">
        <h1 className="text-2xl font-semibold">Owner sign-in isn&apos;t set up yet</h1>
        <p className="mt-3 text-muted">Add the Clerk keys to the environment to enable the owner dashboard. Booking pages and texts work without it.</p>
      </main>
    );
  }
  return <ClerkProvider>{children}</ClerkProvider>;
}
