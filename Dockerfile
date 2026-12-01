# syntax=docker/dockerfile:1

# ─────────────────────────────────────────────────────────────────────────────
# Base: hanya utilitas entrypoint yang dipakai semua stage.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22-alpine AS base

WORKDIR /app

# DATABASE_URL yang menunjuk loopback di host harus diarahkan ke gateway
# Docker, karena "127.0.0.1" di dalam container adalah container itu sendiri.
COPY --chmod=755 <<'EOF' /usr/local/bin/mobile-api-entrypoint
#!/bin/sh
set -eu
: "${DATABASE_URL:?DATABASE_URL wajib diisi}"
DATABASE_URL="$(node -e '
  try {
    const original = process.env.DATABASE_URL;
    const url = new URL(original);
    if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
      url.hostname = "host.docker.internal";
      process.stdout.write(url.toString());
    } else {
      process.stdout.write(original);
    }
  } catch {
    console.error("DATABASE_URL tidak valid");
    process.exit(1);
  }
')"
export DATABASE_URL
exec "$@"
EOF

ENTRYPOINT ["/usr/local/bin/mobile-api-entrypoint"]

# ─────────────────────────────────────────────────────────────────────────────
# Build: install seluruh dependency lalu kompilasi TypeScript.
# ─────────────────────────────────────────────────────────────────────────────
FROM base AS build

# Toolchain hanya dipakai bila prebuild native (bcrypt) tidak tersedia untuk
# platform ini; tanpa ini build bisa gagal saat node-gyp mencoba kompilasi.
RUN apk add --no-cache python3 make g++

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ─────────────────────────────────────────────────────────────────────────────
# Migrations: butuh drizzle-kit (devDependency) + folder drizzle.
# Dijalankan sebagai service sekali pakai oleh docker compose.
# ─────────────────────────────────────────────────────────────────────────────
FROM build AS migrations

COPY drizzle.config.js ./
COPY drizzle ./drizzle

# drizzle-kit membaca DATABASE_URL dari environment, bukan dari file .env.
ENV NODE_ENV=production
# Folder milik root; container ini jalan sebagai root agar tidak gagal menulis
# cache saat drizzle-kit menyiapkan migrasi.
CMD ["npx", "drizzle-kit", "migrate"]

# ─────────────────────────────────────────────────────────────────────────────
# Production runtime: hanya dependency produksi + hasil kompilasi.
# ─────────────────────────────────────────────────────────────────────────────
FROM base AS production

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --from=build /app/dist ./dist

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "dist/server.js"]
