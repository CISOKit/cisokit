FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
FROM dependencies AS build
COPY selfhost/index.html selfhost/attachment.mjs selfhost/model.mjs selfhost/public-paths.mjs selfhost/sso-presets.mjs selfhost/catalog.mjs selfhost/coverage.mjs selfhost/libraries.mjs selfhost/guest-agreement.mjs selfhost/vite.config.mjs selfhost/
COPY selfhost/frameworks/ selfhost/frameworks/
COPY selfhost/uplift/ selfhost/uplift/
COPY tailwind.config.ts postcss.config.js ./
COPY src/ src/
COPY docs/ docs/
COPY DEPLOY_WITH_CLAUDE.md SECURITY.md ./
COPY public/fonts/ public/fonts/
RUN npm run build:selfhost
FROM dependencies AS runtime-deps
# Reproduce the production subset from the same lock and cached tarballs.
RUN npm ci --offline --omit=dev --ignore-scripts --no-audit --no-fund
FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS node-runtime
# Take the loader and C++ runtime from the same pinned image as Node.
RUN mkdir -p /runtime/lib /runtime/usr/lib /runtime/etc/ssl/certs /runtime/tmp \
    && cp -L /lib/ld-musl-*.so.1 /runtime/lib/ \
    && cp -L /usr/lib/libstdc++.so.6 /usr/lib/libgcc_s.so.1 /runtime/usr/lib/ \
    && cp /etc/ssl/certs/ca-certificates.crt /runtime/etc/ssl/certs/ \
    && mkdir -p /runtime/run/local /runtime/run/database /runtime/run/store /runtime/run/objects \
    && touch /runtime/run/objects/.initialized \
    && chown 1000:1000 /runtime/run/* /runtime/tmp
FROM scratch
COPY --from=node-runtime /runtime/ /
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
ENV PATH=/usr/local/bin
WORKDIR /app
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.txt ./
COPY docs/manifest.json docs/manifest.json
COPY --from=runtime-deps /app/node_modules node_modules
COPY --from=build /app/dist-selfhost dist
COPY selfhost/*.mjs ./selfhost/
COPY selfhost/frameworks/ ./selfhost/frameworks/
COPY selfhost/uplift/ ./selfhost/uplift/
COPY selfhost/migrations/ ./selfhost/migrations/
ARG SOURCE_DIGEST
LABEL org.cisokit.source-digest=$SOURCE_DIGEST
USER 1000:1000
CMD ["node","selfhost/api.mjs"]


