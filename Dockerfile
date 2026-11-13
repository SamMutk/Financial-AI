# Stage 1: Build & Dependency Installation
FROM node:18-alpine AS builder

WORKDIR /usr/src/app

# Copy package manifests first for caching layers
COPY package*.json ./

# Install production dependencies
RUN npm ci --only=production

# Stage 2: Minimal Production Runner Image
FROM node:18-alpine AS runner

WORKDIR /usr/src/app

ENV NODE_ENV=production
ENV PORT=5000

# Copy node_modules from builder
COPY --from=builder /usr/src/app/node_modules ./node_modules
COPY package*.json ./

# Copy application source code
COPY . .

# Expose server port
EXPOSE 5000

# Non-root user safety
USER node

# Healthcheck endpoint monitoring
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://localhost:5000/api/health || exit 1

CMD ["sh", "-c", "node migrate.js && node server.js"]