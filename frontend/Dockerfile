# syntax=docker/dockerfile:1

FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

ARG VITE_API_BASE_URL=""
ARG VITE_PEER_HOST=""
ARG VITE_PEER_PORT=""
ARG VITE_PEER_PATH=""
ARG VITE_PEER_SECURE=""
ARG VITE_ICE_SERVERS=""

ENV VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_PEER_HOST=${VITE_PEER_HOST} \
    VITE_PEER_PORT=${VITE_PEER_PORT} \
    VITE_PEER_PATH=${VITE_PEER_PATH} \
    VITE_PEER_SECURE=${VITE_PEER_SECURE} \
    VITE_ICE_SERVERS=${VITE_ICE_SERVERS}

COPY . .
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine AS runtime

COPY --chown=101:101 nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --chown=101:101 nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=101:101 /app/dist /usr/share/nginx/html

USER 101
EXPOSE 8080

HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=3 \
    CMD wget -q -T 3 -O /dev/null http://127.0.0.1:8080/healthz || exit 1
