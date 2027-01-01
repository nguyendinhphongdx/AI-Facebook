# The machine that keeps the messages, for a server. See docs/11-server.md
FROM node:22-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npm run bundle

FROM node:22-slim
ENV NODE_ENV=production PARLEY_HOME=/data
WORKDIR /app
COPY --from=build /src/package.json ./
COPY --from=build /src/dist ./dist
COPY --from=build /src/dist-web ./dist-web
COPY --from=build /src/agent ./agent
RUN ln -s /app/dist/cli.js /usr/local/bin/parley && chmod +x dist/cli.js && mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8791/tcp
HEALTHCHECK --interval=30s --timeout=10s --start-period=10s CMD ["parley", "hub", "status"]
# Node does not act on signals by default as the first process, but Parley handles the ones Docker sends.
ENTRYPOINT ["parley"]
CMD ["hub"]
