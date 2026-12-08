FROM node:20-alpine

WORKDIR /app

# 后端零依赖，只拷 server 即可
COPY server ./server

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server/index.js"]
