# The viewer, with trip state baked in.
#
# This image serves plans that already exist. It does not run the agent, and it
# needs no model credentials: `src/web/jobs.ts` imports the orchestrator as a
# type only and resolves it lazily, so nothing on the read path reaches the
# Agent SDK. Proven by deleting the SDK from node_modules and loading both
# trips — see RUN-NOTES.
#
# State is copied in at build time rather than mounted. Nothing writes on a
# read-only deploy, so a volume would buy durability for writes that never
# happen. The tradeoff is that new trips need a rebuild, which is the right
# shape: the agent runs on your machine, and deploying is how its output ships.

FROM node:24-slim AS build
WORKDIR /app

# Dependencies first, so a change to source or state does not re-fetch them.
COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json next.config.ts ./
COPY app ./app
COPY src ./src
COPY specs ./specs

# `next build` runs TypeScript, which type-checks files the app imports. The
# stages are reachable as types from jobs.ts even though no value is, so they
# have to be present to build. They are not loaded at runtime.
COPY fixtures ./fixtures

RUN npm run web:build

# ---------------------------------------------------------------------------

FROM node:24-slim AS run
WORKDIR /app
ENV NODE_ENV=production

# A viewer starts nothing. The two mutating routes refuse with 403, which is
# what makes binding 0.0.0.0 safe: the image is reachable, and the thing that
# would spend money is not.
ENV READ_ONLY=1

# Where the baked state lives. jobs.ts resolves a relative STATE_DIR against
# the working directory, which is this WORKDIR.
ENV STATE_DIR=state

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=build /app/.next ./.next
COPY next.config.ts ./

# The plans themselves. Everything the viewer serves comes from here.
COPY state ./state

# Railway and most hosts inject PORT; `next start` reads it. 3000 is the
# fallback for a plain `docker run`.
ENV PORT=3000
EXPOSE 3000

CMD ["npx", "next", "start", "--hostname", "0.0.0.0"]
