// Mail written in the app: built into a message (for sending, or for Drafts) and sent through mail-send, which
// passes it to the sender's own provider signed in as that account. mail-send checks the person's archive
// password with Dovecot and lets them send only from their own addresses, so a refusal here is final.

import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer";

export interface Outgoing {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly inReplyTo: string | null;
  readonly references: readonly string[];
  readonly attachments: readonly { readonly filename: string; readonly contentType: string; readonly content: Buffer }[];
  /** A calendar answer (iTIP), sent as the message's text/calendar part so calendar apps act on it. */
  readonly calendar?: { readonly method: "REPLY"; readonly content: string };
}

export class SendRefused extends Error {}

function options(mail: Outgoing) {
  return {
    from: mail.from,
    to: [...mail.to],
    cc: [...mail.cc],
    bcc: [...mail.bcc],
    subject: mail.subject,
    text: mail.text,
    ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}),
    ...(mail.references.length ? { references: [...mail.references] } : {}),
    attachments: mail.attachments.map((a) => ({ filename: a.filename, contentType: a.contentType, content: a.content })),
    ...(mail.calendar ? { icalEvent: { method: mail.calendar.method, content: mail.calendar.content } } : {}),
  };
}

/** The message as it would be sent, Bcc kept (only Drafts sees it), for saving as a draft. */
export async function buildDraft(mail: Outgoing): Promise<Buffer> {
  const node = new MailComposer(options(mail)).compile();
  node.keepBcc = true;
  return await new Promise<Buffer>((resolve, reject) => {
    node.build((error, message) => (error ? reject(error) : resolve(message)));
  });
}

/** Sends the message and returns its Message-ID, so the conversation can wait until the provider shows it. */
export async function send(host: string, port: number, person: string, password: string, mail: Outgoing): Promise<string> {
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: false,
    ignoreTLS: true, // Docker's network only: mail-send offers no TLS on 587 to the apps beside it
    auth: { user: person, pass: password },
    connectionTimeout: 15_000,
  });
  try {
    const info = await transport.sendMail(options(mail));
    return info.messageId;
  } catch (error) {
    const code = (error as { responseCode?: number }).responseCode;
    if (code !== undefined && code >= 500) throw new SendRefused((error as Error).message);
    throw error;
  } finally {
    transport.close();
  }
}
