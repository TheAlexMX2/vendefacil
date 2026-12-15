# VendeFácil Backend API

Backend multi-tenant en **Node.js + TypeScript + Fastify + PostgreSQL + Redis/BullMQ** para VendeFácil (`vendefacil.online`).

## Requisitos locales
- Node.js 22+
- Docker y Docker Compose (para PostgreSQL 16 y Redis 7)

## Arranque rápido

1. Levanta PostgreSQL y Redis desde la raíz del repositorio:
   ```bash
   docker compose up -d postgres redis
   ```

2. Instala dependencias y copia las variables de entorno:
   ```bash
   cd backend
   cp .env.example .env
   npm install
   ```

3. Ejecuta las migraciones SQL:
   ```bash
   npm run db:migrate
   ```

4. Inicia la API (puerto `3001`) y el worker en terminales separadas:
   ```bash
   npm run dev
   npm run worker
   ```

5. Ejecuta la suite de pruebas unitarias y de integración contra PostgreSQL real:
   ```bash
   npm test
   ```
