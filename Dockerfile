# Cortex: one container, app + API + data.
#   docker run -p 8080:8080 -v cortex-data:/data ghcr.io/fergtato/cortex
# SQLite and uploaded files live in /data. See docs/self-hosting.md.

# --- build web + server ---
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY vendor vendor
COPY apps/web/package.json apps/web/
COPY apps/server/package.json apps/server/
COPY packages/ui/package.json packages/ui/
COPY packages/core/package.json packages/core/
COPY packages/icons/package.json packages/icons/
COPY modules/bookmarks/package.json modules/bookmarks/
COPY modules/books/package.json modules/books/
COPY modules/calendar/package.json modules/calendar/
COPY modules/canvas/package.json modules/canvas/
COPY modules/finance/package.json modules/finance/
COPY modules/flows/package.json modules/flows/
COPY modules/health/package.json modules/health/
COPY modules/home/package.json modules/home/
COPY modules/lists/package.json modules/lists/
COPY modules/notes/package.json modules/notes/
COPY modules/outfits/package.json modules/outfits/
COPY modules/projects/package.json modules/projects/
COPY modules/capture/package.json modules/capture/
COPY modules/today/package.json modules/today/
COPY modules/music/package.json modules/music/
COPY modules/recipes/package.json modules/recipes/
COPY modules/watchlist/package.json modules/watchlist/
# --ignore-scripts: better-sqlite3 has a binding.gyp, so npm 11 would try to
# compile it (no toolchain on alpine). It ships prebuilt N-API binaries for
# musl, which it loads at runtime, so nothing needs to build here. Same
# behaviour as npm 12 locally, which doesn't run install scripts by default.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

# --- runtime: Node + the bundled server + static web + the one native dep ---
FROM node:24-alpine
# CI passes the commit (sha-abc1234 or a release tag) so Settings shows which build is running.
ARG CORTEX_VERSION=2.0.0-dev
ENV CORTEX_VERSION=$CORTEX_VERSION \
    NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    WEB_DIST=/app/web
WORKDIR /app
# Bookmarks' "Save video" runs yt-dlp (no shell, fixed arguments) and ffmpeg
# to merge YouTube's separate 720p video and audio. Build with
# --build-arg VIDEO_TOOLS=false to leave them out; the option then hides itself.
ARG VIDEO_TOOLS=true
RUN if [ "$VIDEO_TOOLS" = "true" ]; then apk add --no-cache yt-dlp-core ffmpeg; fi
COPY --from=build /src/apps/server/dist ./server
COPY --from=build /src/apps/web/dist ./web
# better-sqlite3 ships prebuilt N-API binaries (incl. musl), so no toolchain is needed.
COPY --from=build /src/node_modules/better-sqlite3/package.json ./node_modules/better-sqlite3/package.json
COPY --from=build /src/node_modules/better-sqlite3/lib ./node_modules/better-sqlite3/lib
COPY --from=build /src/node_modules/better-sqlite3/prebuilds ./node_modules/better-sqlite3/prebuilds
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server/server.mjs"]
