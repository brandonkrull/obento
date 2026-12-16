# Portal: the home screen

Purpose: The family's home screen at `https://<APPS_DOMAIN>`: a greeting, one sentence on how the home is doing,
the apps as a bento board, quick search (⌘K / Ctrl-K) and the owner's corner ("Looking after it"). A small Next.js
app that replaced Homepage.

Owner: The domain module (`modules/domain`), which builds and runs it as the `portal` container and owns its
route and checks.

Authority: This folder is the app's source. What it shows comes from `/config/tiles.yaml`, which `install.sh`
writes from each module's `portal.yaml` (format in `modules/README.md`); edit those, never the generated file.
Settings come from `.env` through `modules/domain/compose.yml`.

Retention: Source only. `node_modules/` and `.next/` are generated and safe to delete. The container keeps no
data: it runs read-only, and folding the owner's corner is remembered only in each browser.

## How it works

- `src/home/`: the rules, free of React and HTTP, each with a `*.test.ts`. `tiles.ts` checks `tiles.yaml` and
  fills `{{DOMAIN}}`, `{{MODEL_SERVER}}` and `{{LARGE_MODEL}}`; `board.ts` orders the family's tiles and lays out
  the grid; `summary.ts` writes the sentence (battery, then drives, then apps, then models); `status.ts` probes
  and caches (2 s per probe, in parallel, 20 s cache).
- `src/server/portal.ts`: the one place that connects those rules to the computer (settings, files, network).
- `src/proxy.ts`: only `APPS_DOMAIN` and loopback names get the home screen; any other address gets "Nothing
  lives at this address" (404).
- `/api/status` takes no input. It only asks the `check` addresses from `tiles.yaml` and the two helpers on
  `127.0.0.1:3011/ups.json` and `:3012/pool.json`, so it can't be used to reach anything else. It never returns
  the check addresses.
- `tiles.yaml` is read again whenever it changes. If it can't be used, the server logs one line saying which
  entry and field are wrong, and the page says the home screen can't be shown. It never crashes.
- Optional files next to `tiles.yaml`: `last-backup` and `last-restore-test` (epoch seconds). Their dates show
  when they're present; when they're absent, nothing is said.
- Words on screen follow `docs/BRAND-BRIEF.md`: "the computer", never "server". The app's name is the quiet
  second line, and there are no padlocks, shields or clouds. Fonts are local files in `src/fonts/`, and nothing
  is fetched from the internet.

## Run it locally

```sh
cd modules/domain/portal
npm ci
npm test && npm run typecheck && npm run lint
npm run build
node sample/stubs.mjs &        # helpers on 3011/3012 and the sample's app ports; --battery, --down=2283, ...
PORTAL_CONFIG=$PWD/sample/tiles.yaml APPS_DOMAIN=home.example.com MODEL_SERVER=127.0.0.1 npm start
```

Open `http://127.0.0.1:3010/` (loopback always gets the home screen). To try the address check, run
`curl -H 'Host: other.example.com' http://127.0.0.1:3010/`, which should give a 404. `sample/tiles.yaml` is
what `install.sh` writes for a home with every module on; the stub flags are listed at the top of
`sample/stubs.mjs`.

## On the computer

`obento up` builds the image from this folder (`Dockerfile`: `npm ci`, then an offline `next build`, then a
standalone runner on `node:24-alpine`) and runs it with host networking on `127.0.0.1:3010`, a read-only root
filesystem, as the `node` user, with `/opt/obento/generated/portal` mounted read-only at `/config`. Settings:
`APPS_DOMAIN`, `MODEL_SERVER` (empty hides the models), `LARGE_MODEL_NAME`, `PORTAL_TITLE` (default `obento`)
and `TZ`. An empty value counts as unset.

Dependencies are kept to `next`, `react`, `react-dom`, `yaml` and `lucide-react`, plus build and test tools. All
are permissively licensed; Next's optional `sharp` is removed from the image.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
