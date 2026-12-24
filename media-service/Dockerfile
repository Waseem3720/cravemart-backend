FROM node:20-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --chown=node:node src ./src
RUN mkdir -p /var/lib/cravemart/uploads/public /var/lib/cravemart/uploads/private \
  && chown -R node:node /app /var/lib/cravemart/uploads

USER node
EXPOSE 3008

CMD ["node", "src/server.js"]
