# Vipaa Worker: Zero-Install Production Dockerfile
# Optimized for SCF Web Function / Cloud Run / Local Container Verification
# Image artifacts (dist/index.js, node_modules, package.json) are pre-assembled outside Docker
FROM node:20-alpine AS runner

WORKDIR /app

# Copy pre-assembled production artifacts
COPY dist/index.js ./dist/
COPY node_modules ./node_modules
COPY package.json ./

# Runtime configuration (SCF Web Function overrides PORT=9000 via scf_bootstrap)
ENV NODE_ENV=production
ENV PORT=8082
ENV HOST=0.0.0.0

USER node

EXPOSE 8082

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8082/health || exit 1

# Start the obfuscated Fastify worker bundle
CMD ["node", "dist/index.js"]
