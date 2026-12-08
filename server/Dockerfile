FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --ignore-scripts
COPY server/tsconfig.json server/tsconfig.json
COPY server/src/ server/src/
COPY desktop/shared/ desktop/shared/
COPY desktop/electron/db/ desktop/electron/db/
COPY desktop/electron/services/ desktop/electron/services/
RUN ./node_modules/.bin/tsc -p server/tsconfig.json && npm prune --omit=dev --ignore-scripts

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production BOOKLIB_DATA=/data BOOKLIB_CONFIG=/config BOOKLIB_PORT=8080
RUN install -d -o node -g node /data /config
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/server/dist/ dist/
USER node
EXPOSE 8080
CMD ["node", "dist/server/src/main.js"]
