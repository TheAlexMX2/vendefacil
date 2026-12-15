import { buildApp } from './app.js';
import { loadEnv } from './lib/env.js';

async function start() {
  const env = loadEnv();
  const { app } = await buildApp({ env });

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Cerrando servidor VendeFácil API...');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
}

start().catch((err) => {
  console.error('Error iniciando servidor:', err);
  process.exit(1);
});
