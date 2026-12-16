import { describe, expect, it } from "vitest";
import { fetchJson, probe, type Fetch } from "./probe";

const answering = (status: number): Fetch => async () => new Response("x", { status });

describe("probe", () => {
  it("counts any answer below 500 as answering", async () => {
    expect(await probe("http://127.0.0.1:1", answering(200))).toBe("up");
    expect(await probe("http://127.0.0.1:1", answering(302))).toBe("up");
    expect(await probe("http://127.0.0.1:1", answering(404))).toBe("up");
    expect(await probe("http://127.0.0.1:1", answering(503))).toBe("down");
  });

  it("counts a refused connection or a timeout as not answering", async () => {
    expect(await probe("http://127.0.0.1:1", async () => Promise.reject(new TypeError("refused")))).toBe("down");
    const hanging: Fetch = (_url, init) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    expect(await probe("http://127.0.0.1:1", hanging, 20)).toBe("down");
  });

  it("asks without following redirects", async () => {
    let seen: RequestInit | undefined;
    await probe("http://127.0.0.1:1", async (_url, init) => {
      seen = init;
      return new Response(null, { status: 200 });
    });
    expect(seen?.redirect).toBe("manual");
  });
});

describe("fetchJson", () => {
  it("reads JSON and gives null for anything else", async () => {
    expect(await fetchJson("http://x", async () => Response.json({ a: 1 }))).toEqual({ a: 1 });
    expect(await fetchJson("http://x", answering(500))).toBeNull();
    expect(await fetchJson("http://x", async () => new Response("not json"))).toBeNull();
  });
});
