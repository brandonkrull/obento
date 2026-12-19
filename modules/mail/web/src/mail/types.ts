// The mail app's own words for what it shows. Free of IMAP, HTTP and React: src/server turns the archive's
// answers into these, and the pages only ever see these.

/** One of a person's accounts, from the list install.sh writes ("<person> <folder> <address> <yes|no>"). */
export interface Account {
  readonly folder: string;
  readonly address: string;
  /** Whether mail-send has an outgoing server for it (Gmail always; others with smtp= in mail-accounts). */
  readonly canSend: boolean;
}

export interface Address {
  readonly name: string;
  readonly address: string;
}

/** A folder as the archive lists it. */
export interface RawFolder {
  readonly path: string;
  readonly specialUse: string | null;
  readonly selectable: boolean;
  /** How many messages it holds, counted only for folders that hide when empty (null for the others). */
  readonly messages: number | null;
}

export type FolderKind = "everything" | "account" | "drafts" | "other";

export interface Folder {
  readonly path: string;
  /** What people see: the last part of the path, or the account's address for an account's own folder. */
  readonly label: string;
  readonly kind: FolderKind;
  readonly depth: number;
}

export interface MessageSummary {
  readonly uid: number;
  readonly from: Address | null;
  readonly to: readonly Address[];
  readonly subject: string;
  /** When it arrived, in ms since 1970 (the archive keeps Gmail's received time). */
  readonly arrived: number;
  readonly seen: boolean;
  readonly flagged: boolean;
  readonly preview: string;
}

export interface MessagePage {
  readonly messages: readonly MessageSummary[];
  readonly total: number;
  readonly page: number;
  readonly pages: number;
}

export interface Attachment {
  readonly index: number;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
}

export interface MessageView {
  readonly uid: number;
  readonly folder: string;
  readonly messageId: string | null;
  readonly references: readonly string[];
  readonly from: Address | null;
  readonly to: readonly Address[];
  readonly cc: readonly Address[];
  readonly replyTo: readonly Address[];
  readonly subject: string;
  /** The Date header, or the arrival time when it has none. */
  readonly date: number;
  readonly flagged: boolean;
  readonly text: string;
  /** The message's own HTML, unsafe: only src/mail/html.ts may turn it into something shown. */
  readonly html: string | null;
  readonly inline: readonly InlineImage[];
  readonly attachments: readonly Attachment[];
  /** A calendar invitation's own text (text/calendar), when the message carries one. */
  readonly invite: string | null;
}

/** An image the HTML refers to by cid:, shown from the message itself. */
export interface InlineImage {
  readonly contentId: string;
  readonly contentType: string;
  readonly base64: string;
}

/** A conversation in a live inbox (mail-live): Gmail's own, or a single message on other servers. */
export interface LiveThread {
  readonly account: string;
  readonly address: string;
  readonly thread: string;
  readonly latest: {
    readonly id: string;
    readonly from: Address | null;
    readonly subject: string;
    /** Seconds since 1970. */
    readonly arrived: number;
    readonly preview: string;
    readonly labels: readonly string[];
  };
  readonly people: readonly string[];
  readonly count: number;
  readonly unread: boolean;
  readonly starred: boolean;
  /** Whether any of its messages has a file attached (pictures in a message's own layout don't count). */
  readonly attachments: boolean;
}

export interface LiveInbox {
  readonly threads: readonly LiveThread[];
  readonly total: number;
  readonly unread: number;
  readonly page: number;
  readonly more: boolean;
  /** Accounts that couldn't be reached, and why. */
  readonly problems: readonly { readonly account: string; readonly address: string; readonly problem: string }[];
}

/** One message of a live conversation, as mail-live sends it (the raw message, base64). */
export interface LiveRawMessage {
  readonly id: string;
  readonly arrived: number;
  readonly seen: boolean;
  readonly flagged: boolean;
  readonly labels: readonly string[];
  readonly raw: string;
}

export type LiveAction = "archive" | "inbox" | "trash" | "spam" | "read" | "unread" | "star" | "unstar" | "label" | "unlabel";

/** What a change in the live mailboxes came to, for the page's note. */
export interface Changed {
  /** "archived:2" and the like; null when there's nothing to say. */
  readonly done: string | null;
  readonly problem: string | null;
}
