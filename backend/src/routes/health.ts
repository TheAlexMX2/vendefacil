import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';

export function registerHealthRoutes(app: FastifyInstance, ctx: AppContext): void {
  app.get('/healthz', async (_request, reply) => {
    try {
      await ctx.pool.query('SELECT 1');
      const redisStatus = await ctx.queues.pingRedis();
      return reply.code(200).send({
        ok: true,
        db: 'ok',
        redis: redisStatus,
      });
    } catch (err) {
      ctx.logger.error({ err }, 'Healthcheck falló');
      return reply.code(503).send({
        ok: false,
        db: 'error',
      });
    }
  });
}
