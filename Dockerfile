# SPDX-License-Identifier: AGPL-3.0-or-later
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server/ ./
COPY web/ /app/web/
ENV WEB_DIR=/app/web/ UPLOADS_DIR=/data/uploads/ MODELS_DIR=/data/modelos/ PORT=3000
RUN mkdir -p /data/uploads /data/modelos && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:3000/saude').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/index.js"]
