FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# اللعبة بدون أي مكتبات خارجية — نسخ الملفات وبس
COPY package.json ./
COPY server.js online.js ./
COPY lib ./lib
COPY data ./data
COPY public ./public

EXPOSE 3000
CMD ["node", "server.js"]
