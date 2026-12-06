FROM golang:1.26-alpine AS builder
WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/open-chess-server ./cmd/server

FROM alpine:3.21
RUN apk add --no-cache ca-certificates \
	&& addgroup -S -g 10001 appgroup \
	&& adduser -S -u 10001 -G appgroup -H -D appuser
WORKDIR /app
COPY --from=builder --chown=appuser:appgroup /out/open-chess-server /app/open-chess-server
USER appuser

EXPOSE 8080
ENTRYPOINT ["/app/open-chess-server"]
