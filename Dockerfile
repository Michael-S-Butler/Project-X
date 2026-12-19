FROM node:22-slim
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci
COPY tsconfig.base.json ./
COPY shared shared
COPY server server
COPY web web
RUN npm run build
ENV NODE_ENV=production PORT=8080 WEB_DIST=/app/web/dist
WORKDIR /app/server
EXPOSE 8080
CMD ["node", "dist/index.js"]
