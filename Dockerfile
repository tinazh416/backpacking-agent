# The viewer, with trip state baked in.
#
# This image serves plans that already exist. It does not run the agent, and it
# needs no model credentials: `src/web/jobs.ts` imports the orchestrator as a
# type only and resolves it lazily, so nothing on the read path reaches the
# Agent SDK. Proven by deleting the SDK from node_modules and loading both
# trips — see RUN-NOTES.
#
# The SDK package is still installed, because it is a production dependency and
# the agent needs it outside the container. It ships and is never loaded. No
# credentials means it cannot be used even if something tried.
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

# Only what the build reads. Verified by hiding specs, fixtures, scripts and
# tests locally and building: tsconfig includes scripts/**/*.ts and
# tests/**/*.ts, but a glob that matches nothing is not an error, and nothing
# under app/ or src/ imports a fixture or a spec. state/ is not here either --
# the one page that reads it is force-dynamic, so nothing is prerendered from
# it at build time.
COPY tsconfig.json next.config.ts ./
COPY app ./app
COPY src ./src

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
# next.config.ts is TypeScript and is parsed at startup. Next bundles its own
# transpiler, so `typescript` is NOT needed here -- verified by hiding
# node_modules/typescript and starting the server, which parsed the config in
# 63ms and served a 200. tsconfig.json comes along as cheap insurance for that
# parse rather than because a failure was observed.
COPY next.config.ts tsconfig.json ./

# The plans themselves. Everything the viewer serves comes from here.
COPY state ./state

# Railway and most hosts inject PORT; `next start` reads it. 3000 is the
# fallback for a plain `docker run`.
ENV PORT=3000
EXPOSE 3000

# The local binary, not npx: one less resolution step, and no path where a
# missing package turns into a registry fetch at container start.
CMD ["./node_modules/.bin/next", "start", "--hostname", "0.0.0.0"]
