"use client";

// Writing a message: from which of your addresses, to whom, the subject and the text, with files attached.
// Send goes out through your own account; Save keeps it in Drafts to finish later.

import { Paperclip, Send } from "lucide-react";
import { useActionState, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { write, type WriteState } from "@/app/write/actions";
import type { Contact } from "@/mail/contacts";
import { fileSize } from "@/mail/format";
import type { Attachment } from "@/mail/types";
import { AddressInput } from "./AddressInput";

export type ComposeSource =
  | { readonly kind: "archive"; readonly folder: string; readonly uid: number }
  | { readonly kind: "live"; readonly account: string; readonly id: string };

export interface ComposeStart {
  readonly addresses: readonly string[];
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly bcc: string;
  readonly subject: string;
  readonly body: string;
  readonly inReplyTo: string | null;
  readonly references: readonly string[];
  /** The message whose attachments can be kept (a forward's original, or the draft being finished). */
  readonly source: ComposeSource | null;
  /** Where to go once it's sent (the conversation it answers), else All mail or the inbox. */
  readonly back: string | null;
  readonly sourceAttachments: readonly Attachment[];
  readonly draftUid: number | null;
  readonly heading: string;
}

const field = "w-full min-w-0 bg-transparent py-2.5 text-base outline-none placeholder:text-ink-soft/70 sm:text-sm";

function Row({ label, htmlFor, children }: { readonly label: string; readonly htmlFor: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-b border-line px-4 sm:px-5">
      <label htmlFor={htmlFor} className="w-14 shrink-0 text-sm text-ink-soft">{label}</label>
      {children}
    </div>
  );
}

export function ComposeForm({ start }: { readonly start: ComposeStart }) {
  const [state, action, pending] = useActionState<WriteState, FormData>(write, { error: null });
  const [showCopies, setShowCopies] = useState(start.cc !== "" || start.bcc !== "");
  const [files, setFiles] = useState<File[]>([]);
  const sendButton = useRef<HTMLButtonElement>(null);
  // The people you write to, for suggestions as you type an address; without them the fields work as before.
  const [contacts, setContacts] = useState<readonly Contact[]>([]);
  useEffect(() => {
    let current = true;
    fetch("/contacts")
      .then((response) => (response.ok ? (response.json() as Promise<{ contacts: Contact[] }>) : { contacts: [] }))
      .then((answer) => current && setContacts(answer.contacts))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, []);

  // ⌘ Enter (Ctrl Enter elsewhere) sends from any field, as in Gmail.
  function onKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || pending) return;
    event.preventDefault();
    sendButton.current?.click();
  }

  if (start.addresses.length === 0) {
    return (
      <section className="flex flex-col gap-3">
        <h1 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">{start.heading}</h1>
        <p className="rounded-2xl border border-line bg-card px-5 py-6 text-ink-soft">
          None of your accounts can send from here yet. Whoever looks after the computer can set that up.
        </p>
      </section>
    );
  }

  return (
    <form action={action} onKeyDown={onKeyDown} className="flex flex-col gap-4">
      <h1 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">{start.heading}</h1>
      <input type="hidden" name="inReplyTo" value={start.inReplyTo ?? ""} />
      <input type="hidden" name="references" value={start.references.join(" ")} />
      <input type="hidden" name="sourceKind" value={start.source?.kind ?? ""} />
      <input type="hidden" name="sourceFolder" value={start.source?.kind === "archive" ? start.source.folder : ""} />
      <input type="hidden" name="sourceUid" value={start.source?.kind === "archive" ? start.source.uid : ""} />
      <input type="hidden" name="sourceAccount" value={start.source?.kind === "live" ? start.source.account : ""} />
      <input type="hidden" name="sourceId" value={start.source?.kind === "live" ? start.source.id : ""} />
      <input type="hidden" name="back" value={start.back ?? ""} />
      <input type="hidden" name="draftUid" value={start.draftUid ?? ""} />

      {/* Not overflow-hidden: the address suggestions hang below their field. */}
      <div className="rounded-2xl border border-line bg-card">
        <Row label="From" htmlFor="from">
          <select id="from" name="from" defaultValue={start.from} className={`${field} cursor-pointer`}>
            {start.addresses.map((address) => (
              <option key={address} value={address}>{address}</option>
            ))}
          </select>
        </Row>
        <Row label="To" htmlFor="to">
          <AddressInput id="to" name="to" defaultValue={start.to} contacts={contacts} autoFocus={start.to === ""} className={field} />
          {!showCopies ? (
            <button type="button" onClick={() => setShowCopies(true)} className="shrink-0 text-sm text-ink-soft hover:text-ink">Cc Bcc</button>
          ) : null}
        </Row>
        {showCopies ? (
          <>
            <Row label="Cc" htmlFor="cc"><AddressInput id="cc" name="cc" defaultValue={start.cc} contacts={contacts} className={field} /></Row>
            <Row label="Bcc" htmlFor="bcc"><AddressInput id="bcc" name="bcc" defaultValue={start.bcc} contacts={contacts} className={field} /></Row>
          </>
        ) : null}
        <Row label="Subject" htmlFor="subject">
          <input id="subject" name="subject" defaultValue={start.subject} className={field} />
        </Row>
        <label htmlFor="body" className="sr-only">Message</label>
        <textarea
          id="body"
          name="body"
          defaultValue={start.body}
          autoFocus={start.to !== ""}
          rows={16}
          className="block min-h-72 w-full resize-y bg-transparent px-4 py-4 text-base leading-relaxed outline-none sm:px-5 sm:text-[15px]"
        />
      </div>

      {start.sourceAttachments.length > 0 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm text-ink-soft">Attachments to include</legend>
          {start.sourceAttachments.map((attachment) => (
            <label key={attachment.index} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="keep" value={attachment.index} defaultChecked className="accent-[var(--accent)]" />
              <span className="truncate">{attachment.filename}</span>
              <span className="text-ink-soft">{fileSize(attachment.size)}</span>
            </label>
          ))}
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full border border-line bg-card px-3.5 py-1.5 text-sm hover:bg-card-hover">
          <Paperclip className="size-4" aria-hidden="true" /> Attach files
          <input
            type="file"
            name="files"
            multiple
            className="sr-only"
            onChange={(event) => setFiles(Array.from(event.currentTarget.files ?? []))}
          />
        </label>
        {files.length > 0 ? (
          <ul className="text-sm text-ink-soft">
            {files.map((file) => <li key={`${file.name}-${file.size}`}>{file.name} · {fileSize(file.size)}</li>)}
          </ul>
        ) : null}
      </div>

      {state.error !== null ? (
        <p role="alert" className="rounded-xl bg-accent-soft px-4 py-3 text-sm text-attention">{state.error}</p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <button
          ref={sendButton}
          type="submit"
          name="intent"
          value="send"
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-full bg-accent px-5 py-2.5 font-medium text-paper hover:opacity-90 disabled:opacity-60"
        >
          <Send className="size-4" aria-hidden="true" /> {pending ? "Working…" : "Send"}
          <kbd className="hidden rounded border border-paper/30 px-1 text-xs font-normal opacity-80 md:inline">⌘↵</kbd>
        </button>
        <button type="submit" name="intent" value="save" disabled={pending} formNoValidate className="rounded-full border border-line bg-card px-5 py-2.5 text-sm hover:bg-card-hover disabled:opacity-60">
          Save draft
        </button>
        <p className="text-xs text-ink-soft sm:ml-2">Sent mail goes out from your own account and shows up here within a few minutes.</p>
      </div>
    </form>
  );
}
