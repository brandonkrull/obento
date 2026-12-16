import { connection } from "next/server";
import { Mark } from "@/components/Mark";
import { portalEnv } from "@/server/portal";

// Shown for any address the home screen doesn't own: another name Traefik passed along (src/proxy.ts) or a path
// that doesn't exist. Rendered per request so the link uses this computer's own address.
export default async function NotFound() {
  await connection();
  const { appsDomain, title } = portalEnv();
  const home = appsDomain === null ? "/" : `https://${appsDomain}/`;
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-6 px-4 py-16 sm:px-6">
      <Mark title={title} />
      <h1 className="font-serif text-3xl font-medium leading-tight sm:text-4xl">Nothing lives at this address.</h1>
      <p className="text-lg leading-relaxed text-ink-soft">
        There&rsquo;s no app here. You&rsquo;ll find all of them on the home screen.
      </p>
      <p>
        <a
          href={home}
          className="inline-flex items-center rounded-full border border-line bg-card px-5 py-2.5 font-medium text-ink hover:bg-card-hover"
        >
          Go to the home screen
        </a>
      </p>
    </main>
  );
}
