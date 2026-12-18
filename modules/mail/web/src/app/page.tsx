import { redirect } from "next/navigation";
import { EVERYTHING } from "@/mail/folders";
import { folderHref, fromRoundcubeLink } from "@/mail/links";
import { liveEnabled } from "@/server/live";

// The front door: the inbox (with live mail), else All mail. Links from the old webmail (Chat's answers carry them) go to the same message here.
export default async function Home({ searchParams }: { readonly searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key, value);
  redirect(fromRoundcubeLink(params) ?? (liveEnabled() ? "/inbox" : folderHref(EVERYTHING)));
}
