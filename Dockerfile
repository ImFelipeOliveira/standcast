ARG APP=api

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8 AS deps
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.5.0@sha256:01967713f1169462f5d7a800801b3371a1061262bb44b9425a9049cee5d8eed8
ARG APP
ENV NODE_ENV=production
ENV PORT=3000
ENV STANDCAST_APP=${APP}
WORKDIR /app
COPY --from=deps --chown=bun:bun /app /app
USER bun
EXPOSE 3000
CMD ["sh", "-c", "case \"$STANDCAST_APP\" in api) bun run db:migrate && exec bun run apps/api/src/main.ts ;; worker) exec bun run apps/worker/src/main.ts ;; *) echo \"APP must be api or worker\" >&2; exit 1 ;; esac"]
