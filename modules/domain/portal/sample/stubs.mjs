// Stand-ins for a local run (AGENTS.md): the two status helpers on 3011/3012 and every app check address in
// sample/tiles.yaml, all on 127.0.0.1. Run with MODEL_SERVER=127.0.0.1 so the models' checks land here too.
//
//   node sample/stubs.mjs [--battery] [--low] [--degraded] [--no-ups] [--empty-pool] [--down=<port>,...]
//
// --battery: on battery with 1 h 40 left; --low: battery low; --degraded: a drive needs attention; --no-ups and
// --empty-pool: the helpers answer as on a computer without a UPS / before the drives exist; --down: these
// ports stay closed (2283 is Photos), so their tiles show "not answering".

import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { parse } from "yaml";

const flags = new Set(process.argv.slice(2).filter((arg) => !arg.startsWith("--down=")));
const down = new Set(
  (process.argv.find((arg) => arg.startsWith("--down="))?.slice(7) ?? "").split(",").filter(Boolean).map(Number),
);

function ups() {
  if (flags.has("--no-ups")) return { power: "No UPS connected", charge: null, runtime: null };
  if (flags.has("--low")) return { power: "Battery low", charge: 9, runtime: 240 };
  if (flags.has("--battery")) return { power: "On battery", charge: 81, runtime: 6000 };
  return { power: "Mains", charge: 100, runtime: 6324 };
}

function pool() {
  if (flags.has("--empty-pool")) return { used: null, free: null, health: null };
  return { used: 1_480_000_000_000, free: 2_390_000_000_000, health: flags.has("--degraded") ? "DEGRADED" : "ONLINE" };
}

function json(response, body) {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

function listen(port, handler) {
  const server = createServer(handler);
  server.on("error", (error) => console.error(`stubs: can't listen on ${port}: ${error.code}`));
  server.listen(port, "127.0.0.1");
}

listen(3011, (request, response) => (request.url === "/ups.json" ? json(response, ups()) : response.writeHead(404).end()));
listen(3012, (request, response) => (request.url === "/pool.json" ? json(response, pool()) : response.writeHead(404).end()));

const tiles = parse(readFileSync(new URL("./tiles.yaml", import.meta.url), "utf8"));
const ports = new Set(
  tiles
    .map((tile) => tile.check?.replace("{{MODEL_SERVER}}", "127.0.0.1"))
    .filter(Boolean)
    .map((check) => new URL(check))
    .filter((url) => url.hostname === "127.0.0.1")
    .map((url) => Number(url.port || 80)),
);
for (const port of ports) {
  if (down.has(port)) continue;
  listen(port, (_request, response) => response.writeHead(200, { "Content-Type": "text/plain" }).end("ok\n"));
}
console.log(`stubs: helpers on 3011 and 3012; apps on ${[...ports].filter((port) => !down.has(port)).join(", ")}`);
