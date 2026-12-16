// The settings the container is started with (modules/domain/compose.yml). compose passes a setting that isn't
// in .env as an empty string, so empty (or blank) counts as unset everywhere.

export interface PortalEnv {
  readonly appsDomain: string | null;
  readonly modelServer: string | null;
  readonly largeModelName: string;
  readonly title: string;
  /** An IANA time zone, or null for the system's own. */
  readonly timeZone: string | null;
  readonly configDir: string;
  readonly configPath: string;
}

export const DEFAULT_CONFIG_PATH = "/config/tiles.yaml";
export const DEFAULT_TITLE = "obento";
export const DEFAULT_LARGE_MODEL = "the model server's large model";

function setting(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function directoryOf(path: string): string {
  const slash = path.lastIndexOf("/");
  if (slash === 0) return "/";
  if (slash < 0) return ".";
  return path.slice(0, slash);
}

function validTimeZone(value: string | null): string | null {
  if (value === null) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return null;
  }
}

export function readEnv(source: Readonly<Record<string, string | undefined>> = process.env): PortalEnv {
  const configPath = setting(source.PORTAL_CONFIG) ?? DEFAULT_CONFIG_PATH;
  return {
    appsDomain: setting(source.APPS_DOMAIN)?.toLowerCase().replace(/\.$/, "") ?? null,
    modelServer: setting(source.MODEL_SERVER),
    largeModelName: setting(source.LARGE_MODEL_NAME) ?? DEFAULT_LARGE_MODEL,
    title: setting(source.PORTAL_TITLE) ?? DEFAULT_TITLE,
    timeZone: validTimeZone(setting(source.TZ)),
    configDir: directoryOf(configPath),
    configPath,
  };
}
