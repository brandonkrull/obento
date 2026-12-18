// "Check for new mail": the inboxes are live already, so this asks for the person's accounts to be copied into
// the archive now instead of at the next 5-minute sync, and shows the page again.

import { RefreshCw } from "lucide-react";
import { checkForMail } from "@/app/live/actions";

export function CheckMail({ back }: { readonly back: string }) {
  return (
    <form action={checkForMail}>
      <input type="hidden" name="back" value={back} />
      <button type="submit" className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-sm text-ink-soft hover:bg-card-hover hover:text-ink">
        <RefreshCw className="size-3.5" aria-hidden="true" /> Check for new mail
      </button>
    </form>
  );
}
