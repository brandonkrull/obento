// The app's settings, from the container's environment (modules/mail/compose.yml). An empty value counts as unset.

export interface MailEnv {
  readonly imapHost: string;
  readonly imapPort: number;
  readonly smtpHost: string;
  readonly smtpPort: number;
  /** Where install.sh puts the account list (accounts) and the app's key (secret). */
  readonly configDir: string;
  readonly timeZone: string | undefined;
}

function value(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw ? raw : undefined;
}

function port(name: string, fallback: number): number {
  const parsed = Number(value(name) ?? fallback);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : fallback;
}

export function readEnv(): MailEnv {
  return {
    imapHost: value("MAIL_IMAP_HOST") ?? "dovecot",
    imapPort: port("MAIL_IMAP_PORT", 31143),
    smtpHost: value("MAIL_SMTP_HOST") ?? "mail-send",
    smtpPort: port("MAIL_SMTP_PORT", 587),
    configDir: value("MAIL_CONFIG") ?? "/config",
    timeZone: value("TZ"),
  };
}
