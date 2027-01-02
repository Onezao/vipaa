# Media Hub: Zero-Install Production Dockerfile (Zero FFmpeg)
# Target: Tencent Cloud Hong Kong SCF (ap-hongkong) / Local Container Verification
# Pre-assembled production artifacts (dist/server.cjs, node_modules/, package.json) are built outside Docker.
FROM node:20-alpine AS runner

WORKDIR /app

# Copy pre-assembled production artifacts (no npm install, no FFmpeg binary)
COPY dist/server.cjs ./dist/
COPY node_modules ./node_modules
COPY package.json ./

# Runtime configuration (SCF Web Function overrides PORT=9000 via scf_bootstrap)
ENV NODE_ENV=production
ENV PORT=8083
ENV HOST=0.0.0.0
ENV MOCK_TTS=false

USER node

EXPOSE 8083

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8083/health || exit 1

# Start the obfuscated Fastify server bundle (zero sourcemap)
CMD ["node", "dist/server.cjs"]
