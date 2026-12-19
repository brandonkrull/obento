# Modules

The optional parts of the setup, one folder each. `MODULES` in `.env` says which are on, for example
`MODULES=domain,opencloud,ups,downloads`; `install.sh` and `obento` do the rest. `obento modules` lists them.

| Module | What it adds | Needs |
|---|---|---|
| `core` | Always on: Immich, Vaultwarden, Jellyfin, AdGuard Home, Scrutiny (`compose/docker-compose.yml`) | |
| `domain` | Your own web addresses (`photos.<APPS_DOMAIN>`, ...) through Traefik, and the portal at `<APPS_DOMAIN>` | `APPS_DOMAIN`, `DESEC_TOKEN` |
| `opencloud` | Files synced across devices (OpenCloud, a Google Drive replacement) | |
| `ups` | A UPS on USB: clean shutdown on low battery, power alerts, the battery on the portal | |
| `downloads` | Automatic TV and film downloads: Seerr, Sonarr, Radarr, Prowlarr, SABnzbd (Usenet), and subtitles with Bazarr | `domain` |
| `pi` | The pi coding agent on the server, with Node.js 22, using your own model server | `PI_URL`, `PI_MODEL` |
| `mail` | A searchable archive of every Gmail account in the family (and other IMAP accounts), kept current every 5 minutes, read in any mail app or obento's mail app at `mail.<APPS_DOMAIN>`, which also shows and tidies each account's real inbox, where people also write mail from their own accounts; `sudo obento mail add` adds an account | `domain` |
| `calendar` | Calendars at home at `calendar.<APPS_DOMAIN>` for the family's phones and Macs (Radicale): each person's own, a shared Family calendar, and their Google calendars kept in step both ways with the mail accounts' app passwords; the Calendar page in the mail app, and answering invitations from email | `mail` |
| `proton` | Proton Mail Bridge on the server, so the mail archive keeps copying a family's email after it moved to Proton (`imap=proton-bridge` accounts) | `mail` |
| `share` | A public page for Immich share links, and nothing else, so people without Tailscale (grandparents) can open them: [Immich Public Proxy](https://github.com/alangrainger/immich-public-proxy) on the internet through Tailscale Funnel, or your own tunnel | Funnel allowed in the tailnet policy, or `SHARE_TUNNEL=none` and `SHARE_PUBLIC_URL` |
| `support` | A support account for whoever looks after the server, off until the family runs `sudo obento support on [hours]`, with every session recorded (`sudo obento support log`) | `OPERATOR_USER` (default `obento-support`) |
| `notes` | Notes at `notes.<APPS_DOMAIN>`: nori, the owner's block-based notes app (linked pages, backlinks, undo), built on the server from a clone, with search by meaning from a small model on the server; `sudo obento setup notes` downloads the model and sets the password | `domain`, `NOTES_SOURCE` |
| `chat` | Chat at `chat.<APPS_DOMAIN>` (Open WebUI) with the model server's models, a small model for titles and search queries (`sudo obento setup chat --models`), reading and writing notes when they're on (`sudo obento setup chat`), searching, reading and writing one person's mail with their own token (`--mail <person>`), and a Models area on the portal: each model, what it's used for and whether it answers | `domain`, `MODEL_SERVER` |
| `kids` | The kids' page at `kids.<APPS_DOMAIN>`, kept off the adults' portal, with what's for them at paths under it: Pip's shell at `/pip/`, a tiny shell and typing games with Pip the cat (`kids/kids-typing`, the program a Raspberry Pi can also run as a child's login shell), and Gametime at `/gametime/`, the owner's learning game (math, reading, Japanese) with a parent dashboard and its own Postgres, fetched from its private repository by `obento update` with a deploy key; `sudo obento setup kids` sets Gametime's parent login and loads the lessons | `domain` |
| `shell` | A nicer terminal: the Starship prompt, fuzzy history (fzf), `z` (zoxide), `ls` and `cat` with colours (eza, bat) | |

### On a model server

A model server is another machine at home with an Nvidia GPU that runs models for the home server
(`OBENTO_ROLE=models` in its `.env`; RUNBOOK "Model server"). obento runs there from the clone, as its owner, with
Docker Compose only. These modules are for that machine, and the home server refuses them (and the other way round):

| Module | What it adds | Needs |
|---|---|---|
| `ollama` | Ollama on the GPU (port 11434): reading attached photos and scans, search by meaning (the same model as the home server's, so either answers), small models; `obento setup ollama` downloads `OLLAMA_MODELS` | |
| `speech` | Speech-to-text for voice notes (port 11450): whisper.cpp built on the machine for its GPU (`SPEECH_CUDA_ARCH`) | |
| `llm` | A large model with llama.cpp's server (port 11440), for pi and agents | `LLM_MODELS_DIR`, `LLM_ARGS` |
| `voice` | Text-to-speech in English and Japanese (port 11460): the Kokoro model behind the OpenAI-compatible speech API, on the GPU; apps send text and get audio back | |

Whatever modules are on, a model server also runs `status` (port 11400; `compose/models-status.yml`): its version
and how its nightly update went, which the home server's `obento check` reads. The home server uses them through
one setting, `MODEL_SERVER`. Search by meaning and voice notes fall back to the
home server's own models while the model server is off.

Without `MODULES` in `.env`, the setup from before modules applies: `opencloud`, `ups` and `pi`, plus `domain` and
`downloads` if the old `COMPOSE_PROFILES` setting names them.

**Turning a module on**: add it to `MODULES`, then `obento update && obento up`. Some have a setup step
afterwards (`sudo obento setup downloads`; see the RUNBOOK). **Off**: remove it, then `obento update && obento
up`: its apps are removed and its addresses and portal tiles go away. Its data stays where it was (for example
`/srv/sonarr`), so turning it back on picks up where it left off. What a module installed on the system itself
(NUT for `ups`, Node.js and pi for `pi`, the tools for `shell`, the sync timer for `mail`, which then does nothing, and Bridge's sign-in in `/srv/proton-bridge` for `proton`) stays until you remove it yourself, except what a module opened to others: turning `share` off takes its page off the internet, and turning `support` off locks the support account (its recordings stay); the line `shell`
adds to each `~/.bashrc` does nothing while the module is off.

## Addresses

With the `domain` module, every app gets `<name>.<APPS_DOMAIN>`. The names come from `HOSTS` in each module's
`module.conf` (`photos`, `files`, `requests`, ...) and can be changed in `.env` with `HOST_<NAME>`, for example
`HOST_REQUESTS=ask` for `ask.<APPS_DOMAIN>`. `install.sh` writes Traefik's routes and the portal's links from
them, and stops if two apps would get the same name. Changing a name means changing it on every device that
uses that app.

## What a module folder holds

Everything is optional except `module.conf`.

| File | What it is | Used by |
|---|---|---|
| `module.conf` | `DESCRIPTION`, `ROLE` (`models` for a model server's module; home server otherwise), `CHECK` (`<app>:<url>` a model server's `obento check` asks), `NEEDS` (other modules), `HOSTS` (`<name>:<app>:<localhost port>[:<path>]`; `@` is `APPS_DOMAIN` itself; with a path such as `/pip`, the app answers only under it, with the path kept, and another app can answer the rest of that address), `TCP_HOSTS` (`<name>:<app>:<Traefik entrypoint>:<localhost port>` for addresses that aren't web pages, with TLS added by Traefik; the entrypoint is in `modules/domain/compose.yml`), `SERVE` (Tailscale serve `<https port>:<local port>` without `domain`) | `scripts/modules.sh` |
| `compose.yml` | The module's apps. Added after `compose/docker-compose.yml`, so paths are relative to `compose/` and `${...}` settings come from the same `.env`. Write each image as `${OBENTO_IMAGE_<SERVICE>:-<image:tag>}` (service name in capitals, `-` as `_`), so `compose/versions.env` can pin it | `obento` |
| `Dockerfile` | An app built on the server instead of downloaded (`build:` in `compose.yml`, with an image name no registry has, such as `obento-<name>:local`). `pull_policy: build` rebuilds it on every `obento up`, from cache when nothing changed (the portal, kids, notes); `pull_policy: never` with a fixed tag builds it once, when that tag is missing (mail, proton). Either way `obento upgrade` never fetches an image of that name, and `obento version --freeze` leaves it out | `obento up` |
| `install.sh` | Server setup for the module (folders, config files, system services), sourced by `install.sh` with its helpers (`install_conf`, `restart_if_stale`, `log`, `warn`, `host_name`, `module_on`); `MODULE_DIR` is the installed copy of the folder. It can add compose files that apply only once something is ready to `MODULE_COMPOSE_FILES` (the kids module adds `gametime.yml` once it has fetched Gametime) | `install.sh` |
| `portal.yaml` | The module's tiles on the portal: a list, one entry per tile, in the format below. `install.sh` joins the lists of the modules that are on, in module order (core first), into `/opt/obento/generated/portal/tiles.yaml` | `domain` |
| `setup.sh` | Connects the module's apps once they run (`sudo obento setup <module>`); safe to re-run | `obento setup` |
| `off.sh` | Undoes what the module opened to others while the module is off (sourced by `install.sh` like `install.sh`, on every run, so it must change nothing on a server that never had the module) | `install.sh` |

### `portal.yaml`

```yaml
- name: Photos                # what the family calls it (required)
  host: "@photos@"            # the address name: @<key>@ from HOSTS, renamed by HOST_<NAME>
  app: Immich
  about: Every photo and video, backed up from your phones
  icon: photos
  area: family
  size: large
  check: http://127.0.0.1:2283
```

| Key | What it is |
|---|---|
| `name` | The tile's name in family words ("Films and TV", not "Jellyfin"). Required |
| `host` | The first label of the app's address, written `"@<key>@"`; the tile links to `https://<host>.<APPS_DOMAIN>` |
| `href` | Instead of `host`, a full address; `{{DOMAIN}}` becomes `APPS_DOMAIN`. With neither, the tile isn't a link |
| `app` | The software's name, shown small (Immich) |
| `about` | One plain line on what it's for; `{{LARGE_MODEL}}` becomes `LARGE_MODEL_NAME` |
| `icon` | One of `photos`, `passwords`, `films`, `files`, `mail`, `notes`, `chat`, `adblock`, `drives`, `requests`, `tv`, `movies`, `downloads`, `indexers`, `subtitles`, `model` |
| `area` | `family` (everyone's apps), `care` (the owner's corner, "Looking after it") or `models` (module chat) |
| `group` | Optional label that keeps tiles together inside `care`, such as `Downloads` |
| `size` | `large` for the one big tile (Photos) |
| `check` | The address the portal asks from the server for the status light; `{{MODEL_SERVER}}` becomes `MODEL_SERVER` |

To add a module: make the folder, pick free ports (`ss -ltn` on the server; see AGENTS.md), add the module to
the table above and to `.env.example`, and check it with and without the module on (AGENTS.md "Verify before
you push").
