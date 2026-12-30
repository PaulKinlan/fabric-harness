# What the tests of a change run in (objects.js). It has the packages of the version that is live, so that most changes need no download.
FROM node:22-trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git && rm -rf /var/lib/apt/lists/*
WORKDIR /packages
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force
COPY src/features/changes/container/test.sh /test.sh
CMD ["sleep", "infinity"]
