FROM node:22-alpine

WORKDIR /app

ENV HOST=0.0.0.0
ENV PORT=10000
ENV CLOUD_SAVE_FILE=/var/data/cloud-saves.json
ENV ACCOUNT_FILE=/var/data/accounts.json

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY . .
RUN npm run build

# Runtime mode is production. Build tools stay installed because npm start uses tsx and cross-env.
ENV NODE_ENV=production

VOLUME ["/var/data"]
EXPOSE 10000

CMD ["npm", "start"]
