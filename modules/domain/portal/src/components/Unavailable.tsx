import { Mark } from "./Mark";

// Shown when tiles.yaml can't be used. The reason is in the portal's log (src/home/config-file.ts); the family
// only needs to know it isn't their doing and who can fix it.
export function Unavailable({ title }: { readonly title: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-4 py-16 sm:px-6">
      <Mark title={title} />
      <h1 className="font-serif text-3xl font-medium leading-tight sm:text-4xl">The home screen can&rsquo;t be shown right now.</h1>
      <p className="text-lg leading-relaxed text-ink-soft">
        The list of apps on the computer needs fixing. This only affects the home screen: the apps still open
        at their usual addresses. Whoever looks after the computer can see what went wrong in the
        portal&rsquo;s log.
      </p>
    </main>
  );
}
