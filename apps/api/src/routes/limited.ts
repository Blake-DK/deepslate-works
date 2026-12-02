import type { FastifyInstance } from "fastify";
import rateLimit from "@fastify/rate-limit";

// The admin, file and database routes each get a limit of their own, the way routes/verify.ts does it (it has why
// Fastify's limiter): a scope with the plugin, and `config: { rateLimit }` on each route declared in it. Both limits
// are per admin and far above what clicking through the pages comes to.

export const READ_LIMIT = { max: 120, timeWindow: 60_000 };
export const ACTION_LIMIT = { max: 20, timeWindow: 60_000 };

/** Declares `routes` in a scope of their own that has the limiter; only a route with `config.rateLimit` is limited. */
export function limited(app: FastifyInstance, routes: (scope: FastifyInstance) => void) {
  app.register(async (scope) => {
    await scope.register(rateLimit, { global: false, hook: "preHandler", keyGenerator: (req) => req.caller?.userId ?? req.ip });
    // the site reads { error: { code, message } }
    scope.setErrorHandler((err: { statusCode?: number }, _req, reply) => {
      if (err.statusCode === 429) return reply.code(429).send({ error: { code: "rate_limited", message: "Too many requests at once. Wait a minute." } });
      return reply.send(err);
    });
    routes(scope);
  });
}
