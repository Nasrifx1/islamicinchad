FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8000 SAFA_DATA_DIR=/app/data
COPY --chown=node:node server.mjs index.html styles.css app.js library.html library.js library-player.css pages.css about.html admin.html admin.css admin.js ./
COPY --chown=node:node deploy-seed ./deploy-seed
RUN mkdir -p /app/data/uploads && chown -R node:node /app/data
USER node
EXPOSE 8000
CMD ["node", "server.mjs"]
