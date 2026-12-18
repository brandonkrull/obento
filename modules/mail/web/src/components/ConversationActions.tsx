"use client";

// The conversation's own actions. Archive, delete, spam and mark unread go back to the inbox at once, the
// conversation already off it (unless marked unread), while mail-live makes the change; the inbox then says
// it's done, or why it couldn't be. (Without scripts, the form goes to act as before.)

import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useEffect } from "react";
import { act } from "@/app/live/actions";
import { withNotice } from "@/mail/notice";
import { sendChange } from "./change";
import { hide, unhide } from "./leaving";

const LEAVING = new Set(["archive", "trash", "spam", "unread"]);

interface Props {
  readonly chosen: string;
  /** This conversation's address, and the inbox it goes back to. */
  readonly back: string;
  readonly afterwards: string;
  readonly className: string;
  readonly children: ReactNode;
}

export function ConversationActions({ chosen, back, afterwards, className, children }: Props) {
  const router = useRouter();
  // The inbox is fetched ahead while the conversation is read, so going back to it is instant.
  useEffect(() => {
    const idle = setTimeout(() => router.prefetch(afterwards, { kind: "full" }), 1_000);
    return () => clearTimeout(idle);
  }, [afterwards, router]);
  const leave = (event: FormEvent<HTMLFormElement>) => {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!(submitter instanceof HTMLButtonElement) || !LEAVING.has(submitter.value)) return;
    event.preventDefault();
    const form = new FormData(event.currentTarget, submitter);
    const gone = submitter.value === "unread" ? [] : [chosen];
    hide(gone);
    router.push(afterwards);
    void sendChange(form).then(
      ({ done, problem }) => {
        if (problem !== null) unhide(gone);
        // Only the inbox it went back to gets the note (or this conversation, if it's still on its way out);
        // someone already reading something else isn't moved.
        const now = window.location.pathname;
        if (now !== new URL(afterwards, window.location.href).pathname && now !== new URL(back, window.location.href).pathname) return;
        router.replace(problem !== null ? withNotice(afterwards, "problem", problem) : done !== null ? withNotice(afterwards, "done", done) : afterwards);
      },
      () => unhide(gone),
    );
  };
  return (
    <form action={act} onSubmit={leave} className={className}>
      <input type="hidden" name="chosen" value={chosen} />
      <input type="hidden" name="back" value={back} />
      <input type="hidden" name="afterwards" value={afterwards} />
      {children}
    </form>
  );
}
