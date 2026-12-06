# Production image for the Atlas API gateway.
# The frontend is deployed to Vercel; inference runs on GPU infrastructure
# (services/inference) behind the gateway.
FROM node:22-slim AS build
WORKDIR /app
COPY apps/api/package*.json ./
RUN npm ci || npm install
COPY apps/api/tsconfig.json ./
COPY apps/api/src ./src
RUN npm run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY apps/api/package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev
COPY --from=build /app/dist ./dist
# models/registry.json is the single source of truth for model metadata.
COPY models ./models
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
USER node
CMD ["node", "dist/index.js"]
