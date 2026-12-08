FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY LICENCE.md ./
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "src/main.ts"]
