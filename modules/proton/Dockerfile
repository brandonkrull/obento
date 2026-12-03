# Proton Mail Bridge without its window (module proton): Proton's own Linux package, checked against the
# checksum Proton published with the release, built on this server by 'obento up'. No ready-made image is used
# because Bridge holds the family's Proton sign-in. RUNBOOK "Proton Mail".
#
# To update: take the new version's .deb and its sha256 from github.com/ProtonMail/proton-bridge/releases,
# change both lines below and the image tag in compose.yml, then 'obento update && obento up proton-bridge'
# (Proton stops accepting very old versions, so do this every few months).
FROM ubuntu:24.04
ARG BRIDGE_VERSION=3.27.2
ARG BRIDGE_SHA256=cf08332dcc4a332c3592476855e2007e6daadbcdac11fab6af83470a3255a8dc

# Only the program itself, not the desktop app (bridge-gui and its Qt libraries): libsecret, glib and libfido2
# are what it links; gnupg and pass hold its keys; socat lets other apps reach it (it only answers 127.0.0.1).
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates curl gnupg pass socat libsecret-1-0 libglib2.0-0 libfido2-1 \
 && curl -fsSL -o /tmp/bridge.deb \
      "https://github.com/ProtonMail/proton-bridge/releases/download/v${BRIDGE_VERSION}/protonmail-bridge_${BRIDGE_VERSION}-1_amd64.deb" \
 && echo "${BRIDGE_SHA256}  /tmp/bridge.deb" | sha256sum -c - \
 && dpkg-deb -x /tmp/bridge.deb /tmp/bridge \
 && install -m 755 /tmp/bridge/usr/lib/protonmail/bridge/bridge /usr/local/bin/bridge \
 && apt-get purge -y curl && apt-get autoremove -y \
 && rm -rf /tmp/bridge /tmp/bridge.deb /var/lib/apt/lists/*

COPY entrypoint.sh /usr/local/bin/entrypoint.sh
# Its settings, keys and mail cache: ${SSD_DATA}/proton-bridge on the server.
VOLUME /root
EXPOSE 143
ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["run"]
