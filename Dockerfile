FROM node:24-bookworm-slim
ARG CODEX_VERSION=0.155.1
ARG CLAUDE_VERSION=2.1.293
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git poppler-utils \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --allow-scripts=@anthropic-ai/claude-code @openai/codex@${CODEX_VERSION} @anthropic-ai/claude-code@${CLAUDE_VERSION}
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY src ./src
COPY public ./public
COPY examples ./examples
RUN mkdir -p /home/node/.codex /home/node/.claude && chown -R node:node /home/node/.codex /home/node/.claude /app
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 PRESENTATIONS_DIR=/presentations CODEX_HOME=/home/node/.codex CLAUDE_CONFIG_DIR=/home/node/.claude
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
