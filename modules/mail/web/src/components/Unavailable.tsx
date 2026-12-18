import { Mark } from "./Mark";

// Shown when Dovecot can't be reached. The reason is in the app's log; the family needs to know it isn't their
// doing and that their mail is still safe.
export function Unavailable() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-4 py-16 sm:px-6">
      <Mark title="Mail" />
      <h1 className="font-serif text-3xl font-medium leading-tight sm:text-4xl">Your mail can&rsquo;t be shown right now.</h1>
      <p className="text-lg leading-relaxed text-ink-soft">
        The computer that keeps it isn&rsquo;t answering. Nothing is lost: try again in a few minutes, and if it
        keeps happening, tell whoever looks after the computer.
      </p>
    </main>
  );
}
