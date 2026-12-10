FROM node:24-alpine

WORKDIR /app

# Dev dependencies are kept so the same image can run the test suite
# (docker compose run --rm backend npm test).
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "dist/index.js"]
