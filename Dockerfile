# One container runs the bot and, when WEB_PORT is set, the web app (PRD §2.2: Railway).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run web:build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production TZ=UTC
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm install --no-save tsx
COPY --from=build /app/src ./src
COPY --from=build /app/web/dist ./web/dist
COPY --from=build /app/tsconfig.json ./
USER node
CMD ["npx", "tsx", "src/index.ts"]
