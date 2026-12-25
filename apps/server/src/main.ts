import { serve } from '@hono/node-server';
import { createServerApp } from './app.js';
import { loadConfig } from './config.js';
import { createDatabase, ensureSchema } from './db/client.js';
import { seedCatalogIfNeeded } from './db/seed.js';
import { logger } from './logger.js';

async function main() {
  const config = loadConfig();
  const dbHandle = await createDatabase(config.databaseUrl);
  await ensureSchema(dbHandle);
  const seedInfo = await seedCatalogIfNeeded(dbHandle);

  const bundle = createServerApp(config, dbHandle);
  if (config.enableSimulator) {
    bundle.simulator.start();
  }

  const server = serve(
    {
      fetch: bundle.app.fetch,
      port: config.port,
      hostname: config.host,
    },
    (info) => {
      logger.info(
        {
          port: info.port,
          host: config.host,
          dbKind: dbHandle.kind,
          restaurants: seedInfo.restaurantsSeeded,
          dishes: seedInfo.dishesSeeded,
          mcpEndpoint: `${config.publicBaseUrl}/mcp`,
        },
        'Twiggy Genie Server listening',
      );
    },
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully...');
    server.close();
    await bundle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Fatal server startup failure');
  process.exit(1);
});
