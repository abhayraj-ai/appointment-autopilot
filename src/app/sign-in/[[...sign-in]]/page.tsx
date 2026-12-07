import { ClerkProvider, SignIn } from "@clerk/nextjs";
import { clerkConfigured } from "@/lib/owner";

export default function SignInPage() {
  if (!clerkConfigured()) return <main className="mx-auto max-w-xl px-5 py-16"><p className="text-muted">Owner sign-in isn&apos;t set up yet.</p></main>;
  return <ClerkProvider><main className="flex justify-center px-5 py-16"><SignIn forceRedirectUrl="/dashboard" /></main></ClerkProvider>;
}
