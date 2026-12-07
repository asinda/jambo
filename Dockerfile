FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
# Variables NEXT_PUBLIC_* : figées dans le bundle à la compilation, donc à passer au BUILD
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_LEGAL_NAME
ARG NEXT_PUBLIC_CONTACT_EMAIL
ARG NEXT_PUBLIC_HOST_NAME
ARG NEXT_PUBLIC_HOST_ADDRESS
ARG NEXT_PUBLIC_HOST_URL
ARG NEXT_PUBLIC_CF_BEACON_TOKEN
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL \
    NEXT_PUBLIC_LEGAL_NAME=$NEXT_PUBLIC_LEGAL_NAME \
    NEXT_PUBLIC_CONTACT_EMAIL=$NEXT_PUBLIC_CONTACT_EMAIL \
    NEXT_PUBLIC_HOST_NAME=$NEXT_PUBLIC_HOST_NAME \
    NEXT_PUBLIC_HOST_ADDRESS=$NEXT_PUBLIC_HOST_ADDRESS \
    NEXT_PUBLIC_HOST_URL=$NEXT_PUBLIC_HOST_URL \
    NEXT_PUBLIC_CF_BEACON_TOKEN=$NEXT_PUBLIC_CF_BEACON_TOKEN
RUN npm run build

FROM node:22-alpine AS runner
# Applique les correctifs de sécurité des paquets Alpine à chaque build
RUN apk upgrade --no-cache
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 nextjs

# Static assets
COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

# Static blog posts (baked into the image; add new .md files and rebuild)
COPY --from=builder /app/posts ./posts
# Histoires de l'informatique (Markdown, lues à l'exécution)
COPY --from=builder /app/stories ./stories

# Seed data — copied to /app/data on first boot if the volume is empty
COPY --from=builder /app/data ./data-seed

COPY docker-entrypoint.sh ./
RUN chmod +x docker-entrypoint.sh

RUN mkdir -p /app/data && chown -R nextjs:nodejs /app

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["node", "server.js"]
