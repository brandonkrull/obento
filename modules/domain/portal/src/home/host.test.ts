import { describe, expect, it } from "vitest";
import { hostName, isHomeAddress } from "./host";

describe("isHomeAddress", () => {
  it.each([
    ["home.example.com", true],
    ["HOME.example.com:443", true],
    ["home.example.com.", true],
    ["127.0.0.1:3010", true],
    ["localhost:3010", true],
    ["[::1]:3010", true],
    ["photos.home.example.com", false],
    ["typo.home.example.com", false],
    ["evil.com", false],
    ["home.example.com.evil.com", false],
    ["", false],
  ])("%s → %s", (host, expected) => {
    expect(isHomeAddress(host, "home.example.com")).toBe(expected);
  });

  it("answers on any address when there is no APPS_DOMAIN", () => {
    expect(isHomeAddress("tamago.tail.ts.net", null)).toBe(true);
  });

  it("reads host names", () => {
    expect(hostName(null)).toBe("");
    expect(hostName("[::1]")).toBe("::1");
  });
});
