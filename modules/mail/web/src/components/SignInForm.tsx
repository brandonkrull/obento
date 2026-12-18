"use client";

import { useActionState } from "react";
import { signIn, type SignInState } from "@/app/signin/actions";

const field = "w-full rounded-xl border border-line bg-card px-4 py-3 text-base text-ink placeholder:text-ink-soft/70 focus:border-accent";

export function SignInForm({ next }: { readonly next: string }) {
  const [state, action, pending] = useActionState<SignInState, FormData>(signIn, { error: null, name: "" });
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="next" value={next} />
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Name</span>
        <input name="name" autoComplete="username" autoCapitalize="none" spellCheck={false} required defaultValue={state.name} className={field} />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">Password</span>
        <input name="password" type="password" autoComplete="current-password" required className={field} />
      </label>
      {state.error !== null ? (
        <p role="alert" className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-attention">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="mt-2 rounded-full bg-accent px-5 py-3 font-medium text-paper hover:opacity-90 disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
