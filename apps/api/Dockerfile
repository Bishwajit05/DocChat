FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @rag/api --include-workspace-root=false
COPY apps/api apps/api
RUN npm run build -w @rag/api && npm prune --omit=dev --workspace @rag/api

FROM node:22-alpine
WORKDIR /app/apps/api
ENV NODE_ENV=production
COPY --from=build /repo/node_modules /app/node_modules
COPY --from=build /repo/apps/api/package.json ./
COPY --from=build /repo/apps/api/dist ./dist
COPY --from=build /repo/apps/api/migrations ./migrations
# Sample documents for "Try with sample documents" (synthetic test files).
COPY fixtures/handbook-v1.pdf fixtures/sales-report.pdf /app/fixtures/
RUN mkdir -p /data/uploads && chown node:node /data/uploads
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
