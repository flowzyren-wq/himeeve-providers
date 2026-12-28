FROM node:22-alpine
WORKDIR /app
COPY manifest.json curated-catalog.json verified-live-channels.json health-report.json ./
COPY backend ./backend
ENV PORT=8080 HOST=0.0.0.0
EXPOSE 8080
CMD ["node", "backend/server.js"]
