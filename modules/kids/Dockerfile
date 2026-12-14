# The kids' page and Pip's shell in the browser (module kids): kids-typing (./kids-typing, the same program the
# Raspberry Pi runs as a child's login shell) behind ttyd, which starts one for each open page, with ghostty-web
# drawing the terminal; and busybox's small web server for the kids' page (./page). Built on this server by
# 'obento up'. RUNBOOK "Kids' page".
#
# To update ghostty-web: take the new version's tarball from registry.npmjs.org/ghostty-web, change both lines
# below to its version and sha256, then 'obento update && obento up'.

FROM rust:1.99-alpine3.22 AS build
# A static program (musl), so it runs on the Ubuntu image below whatever its C library.
RUN apk add --no-cache musl-dev
WORKDIR /src
COPY kids-typing/ ./
RUN cargo build --release --locked

FROM alpine:3.22 AS page
ARG GHOSTTY_WEB_VERSION=0.4.0
ARG GHOSTTY_WEB_SHA256=90bf473b6c7f43ab5e52ee98d8295e04fb1c6b07b928e9795489df1e8cb8802e
RUN apk add --no-cache curl
RUN curl -fsSL -o /tmp/ghostty-web.tgz "https://registry.npmjs.org/ghostty-web/-/ghostty-web-${GHOSTTY_WEB_VERSION}.tgz" \
 && echo "${GHOSTTY_WEB_SHA256}  /tmp/ghostty-web.tgz" | sha256sum -c - \
 && tar -xzf /tmp/ghostty-web.tgz -C /tmp
COPY terminal.html /tmp/terminal.html
# ttyd serves a single page, so ghostty-web (its browser build, with the terminal engine inside) goes into it.
RUN sed -e '/^@GHOSTTY_WEB@$/{r /tmp/package/dist/ghostty-web.umd.cjs' -e 'd}' /tmp/terminal.html > /tmp/index.html \
 && ! grep -q '@GHOSTTY_WEB@' /tmp/index.html

FROM ubuntu:24.04
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ttyd busybox \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --no-create-home --home-dir /data --uid 10001 pip
COPY --from=build /src/target/release/kids-typing /usr/local/bin/kids-typing
COPY --from=page /tmp/index.html /usr/share/kids-typing/index.html
COPY page/ /usr/share/kids-page/
USER pip
# Players, their files (a playground folder: kids-typing isn't a login shell here) and settings.
ENV HOME=/data XDG_DATA_HOME=/data XDG_CONFIG_HOME=/data/config
WORKDIR /data
EXPOSE 7681
# Pip's shell at /pip/ of the kids' address. --writable: keys typed in the page reach the program (ttyd is
# read-only without it). The kids' page runs from this image too, with busybox httpd (compose.yml).
ENTRYPOINT ["ttyd", "--port", "7681", "--base-path", "/pip", "--writable", "--index", "/usr/share/kids-typing/index.html", "kids-typing"]
