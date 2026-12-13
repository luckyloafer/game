import { createGameServer } from './app';
import { ConfigError, loadConfig } from './config';
import { ContentStore } from './content/ContentStore';
import { createLogger, errorFields } from './logger';

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);
  const content = await ContentStore.load(config.contentDir);
  const server = createGameServer({ config, content, logger });
  server.onShutdown(() => {
    logger.info('server stopped');
  });
  await server.listen(config.port, config.host);
  logger.info('server listening', {
    host: config.host,
    port: config.port,
    env: config.env,
    areas: content.ids,
    servesClient: config.clientDir !== null,
  });
}

main().catch((error: unknown) => {
  // Configuration problems are operator errors: print them plainly.
  if (error instanceof ConfigError) console.error(error.message);
  else
    console.error(
      JSON.stringify({ level: 'error', message: 'startup failed', ...errorFields(error) }),
    );
  process.exit(1);
});
