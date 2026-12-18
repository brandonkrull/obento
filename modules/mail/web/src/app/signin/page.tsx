import { redirect } from "next/navigation";
import { Mark } from "@/components/Mark";
import { SignInForm } from "@/components/SignInForm";
import { signedIn } from "@/server/mail";

export const dynamic = "force-dynamic";

export default async function SignIn({ searchParams }: { readonly searchParams: Promise<{ next?: string; expired?: string }> }) {
  const { next, expired } = await searchParams;
  if (expired === undefined && (await signedIn()) !== null) redirect("/");
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 px-4 py-16 sm:px-6">
      <Mark title="Mail" />
      <div>
        <h1 className="font-serif text-3xl font-medium leading-tight sm:text-4xl">Sign in to your mail</h1>
        <p className="mt-2 text-ink-soft">
          {expired !== undefined
            ? "Your password changed or your sign-in ran out. Sign in again to carry on."
            : "Use the name and password you were given for your mail on this computer."}
        </p>
      </div>
      <SignInForm next={next ?? ""} />
    </main>
  );
}
