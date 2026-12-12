FROM node:20-alpine

WORKDIR /app

# The repository currently does not include a lockfile. Install from the
# exact direct dependency versions declared in package.json.
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY . .

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
