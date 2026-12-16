import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG_PATH, DEFAULT_LARGE_MODEL, DEFAULT_TITLE, readEnv } from "./env";

describe("readEnv", () => {
  it("treats empty settings, as compose passes them, as unset", () => {
    const env = readEnv({ APPS_DOMAIN: "", MODEL_SERVER: "", LARGE_MODEL_NAME: "", PORTAL_TITLE: " ", TZ: "", PORTAL_CONFIG: "" });
    expect(env).toEqual({
      appsDomain: null,
      modelServer: null,
      largeModelName: DEFAULT_LARGE_MODEL,
      title: DEFAULT_TITLE,
      timeZone: null,
      configDir: "/config",
      configPath: DEFAULT_CONFIG_PATH,
    });
    expect(DEFAULT_TITLE).toBe("obento");
    expect(DEFAULT_LARGE_MODEL).toBe("the model server's large model");
  });

  it("reads set values, lowercasing the domain and dropping a trailing dot", () => {
    const env = readEnv({ APPS_DOMAIN: "Home.Example.com.", MODEL_SERVER: "10.0.0.5", LARGE_MODEL_NAME: "Qwen", PORTAL_TITLE: "Krulls", TZ: "America/Los_Angeles", PORTAL_CONFIG: "sample/tiles.yaml" });
    expect(env.appsDomain).toBe("home.example.com");
    expect(env.title).toBe("Krulls");
    expect(env.timeZone).toBe("America/Los_Angeles");
    expect(env.configDir).toBe("sample");
  });

  it("ignores a time zone it doesn't know", () => {
    expect(readEnv({ TZ: "Mars/Olympus" }).timeZone).toBeNull();
  });
});
