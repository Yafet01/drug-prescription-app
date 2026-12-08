# 1. Build the React frontend
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
# a failing test stops the build, and the host keeps the old version running
COPY data/prescriptions.csv /data/prescriptions.csv
RUN node --test test/*.test.mjs
RUN npm run build

# 2. Build the Go server (pure Go SQLite, so no C toolchain needed)
FROM golang:1.26-alpine AS server
WORKDIR /src
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
COPY data/prescriptions.csv /data/prescriptions.csv
RUN CGO_ENABLED=0 go test ./...
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/server . && mkdir -p /out/var

# 3. A small image with just the binary, the model, the seed data and the built site
FROM gcr.io/distroless/static-debian12
WORKDIR /app
COPY --from=server /out/server ./server
COPY server/model ./model
COPY data/prescriptions.csv ./data/prescriptions.csv
COPY --from=web /web/dist ./web
# run as an unprivileged user (uid 1000)
COPY --from=server --chown=1000:1000 /out/var ./var
USER 1000
ENV PORT=7860 DB_PATH=/app/var/app.db SEED_CSV=/app/data/prescriptions.csv MODEL_DIR=/app/model STATIC_DIR=/app/web SECURE_COOKIES=1
EXPOSE 7860
ENTRYPOINT ["/app/server"]
