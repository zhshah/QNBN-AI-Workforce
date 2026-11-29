# Build the web UI, then run the Node server with production dependencies only.
FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The lockfile resolves from a private npm mirror; fetch the same tarballs (integrity-checked) from the public registry.
RUN sed -i -E 's#https://[^"]*/_packaging/[^/]+/npm/registry/#https://registry.npmjs.org/#g' package-lock.json \
 && npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
RUN npx vite build && npm prune --omit=dev

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY server ./server
# `node scripts/preflight.js` checks every Azure dependency from inside the container, with the app's own identity.
COPY scripts ./scripts
# The Azure file share is mounted on data/; without one the folder is still writable for the node user.
RUN mkdir data && chown node:node data
USER node
EXPOSE 3000
CMD ["node", "server/index.js"]
