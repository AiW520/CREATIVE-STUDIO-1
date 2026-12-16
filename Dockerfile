FROM node:22-alpine
ENV NODE_ENV=production MUSE_BIND=0.0.0.0 MUSE_DATA_DIR=/var/lib/muse-studio MUSE_STATIC_ROOT=/app/dist
WORKDIR /app
RUN apk add --no-cache ffmpeg
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.mjs ./
COPY lib ./lib
COPY dist ./dist
RUN chmod -R a+rX /app/dist /app/lib /app/server.mjs /app/node_modules \
    && addgroup -S studio && adduser -S -G studio studio \
    && mkdir -p /var/lib/muse-studio/assets \
    && chown -R studio:studio /var/lib/muse-studio
USER studio
EXPOSE 8787
VOLUME ["/var/lib/muse-studio"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
