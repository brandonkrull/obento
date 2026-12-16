# syntax=docker/dockerfile:1
# The obento home screen (AGENTS.md). Built on the computer by the domain module (modules/domain/compose.yml,
# pull_policy: build), or by hand: docker build -t obento-portal:local modules/domain/portal
# Only `npm ci` uses the network; the build itself runs without it (fonts are local files), and the image runs as
# a non-root user on a read-only root filesystem: nothing in it writes at run time.

FROM node:24.16.0-alpine3.22 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

FROM node:24.16.0-alpine3.22 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN --network=none npm run build

FROM node:24.16.0-alpine3.22 AS run
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=127.0.0.1 PORT=3010
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# Next traces sharp (image resizing, with LGPL libvips) into the standalone output; the portal doesn't resize
# images (images.unoptimized), so it stays out of the image.
RUN rm -rf node_modules/sharp node_modules/@img
USER node
EXPOSE 3010
CMD ["node", "server.js"]
