FROM node:22-alpine

WORKDIR /app

COPY package*.json ./

RUN npm ci --omit=dev

COPY . .

RUN npm exec -- prisma generate

EXPOSE 4000

CMD ["sh", "-c", "npm exec -- prisma migrate deploy && exec node server.js"]
