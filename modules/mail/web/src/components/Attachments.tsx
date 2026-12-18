// A message's attachments: pictures as previews, and anything the browser can show safely (PDF, text, sound,
// video) opening in a new tab; every one can also be saved. The rest are downloads (src/mail/attachments.ts).

import { Download, FileText, Paperclip } from "lucide-react";
import { viewable } from "@/mail/attachments";
import { fileSize } from "@/mail/format";
import type { Attachment } from "@/mail/types";

interface Props {
  /** Where the message's attachments are: `${prefix}/<index>${suffix}`. */
  readonly prefix: string;
  readonly suffix?: string;
  readonly attachments: readonly Attachment[];
}

/** The attachments of a message in the archive. */
export function archiveAttachments(uid: number, folder: string): { prefix: string; suffix: string } {
  return { prefix: `/attachment/${uid}`, suffix: `/${folder.split("/").map(encodeURIComponent).join("/")}` };
}

export function Attachments({ prefix, suffix = "", attachments }: Props) {
  const href = (index: number, view: boolean) => `${prefix}/${index}${suffix}${view ? "?view=1" : ""}`;
  return (
    <section aria-label="Attachments">
      <h2 className="mb-2 flex items-center gap-1.5 text-sm font-medium text-ink-soft">
        <Paperclip className="size-4" aria-hidden="true" /> {attachments.length === 1 ? "1 attachment" : `${attachments.length} attachments`}
      </h2>
      <ul className="flex flex-wrap items-start gap-2">
        {attachments.map((attachment) => {
          const kind = viewable(attachment.contentType, attachment.filename);
          const save = href(attachment.index, false);
          return (
            <li key={attachment.index} className="flex overflow-hidden rounded-xl border border-line bg-card text-sm">
              {kind !== null ? (
                <a href={href(attachment.index, true)} target="_blank" rel="noopener" className="flex flex-col hover:bg-card-hover" title={`Open ${attachment.filename}`}>
                  {kind === "image" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={href(attachment.index, true)} alt="" loading="lazy" className="h-32 w-48 bg-paper-deep object-cover" />
                  ) : null}
                  <span className="flex items-center gap-2 px-4 py-2">
                    {kind !== "image" ? <FileText className="size-4 shrink-0 text-ink-soft" aria-hidden="true" /> : null}
                    <span className="flex min-w-0 flex-col">
                      <span className="max-w-48 truncate font-medium">{attachment.filename}</span>
                      <span className="text-xs text-ink-soft">{fileSize(attachment.size)}</span>
                    </span>
                  </span>
                </a>
              ) : (
                <a href={save} download={attachment.filename} className="flex flex-col px-4 py-2 hover:bg-card-hover">
                  <span className="max-w-64 truncate font-medium">{attachment.filename}</span>
                  <span className="text-xs text-ink-soft">{fileSize(attachment.size)}</span>
                </a>
              )}
              <a href={save} download={attachment.filename} aria-label={`Save ${attachment.filename}`} title="Save" className="flex items-center border-l border-line px-3 text-ink-soft hover:bg-card-hover hover:text-ink">
                <Download className="size-4" aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
