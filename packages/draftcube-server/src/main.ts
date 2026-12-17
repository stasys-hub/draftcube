import { loadServerConfig } from './config.js';
import { startServer } from './server.js';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const main = async (): Promise<void> => {
  const config = loadServerConfig();
  const instance = await startServer(config);

  if (config.logLevel !== 'silent') {
    console.log(
      JSON.stringify({
        level: 'info',
        type: 'server_started',
        host: instance.host,
        port: instance.port,
        dataDir: config.dataDir,
        staticDir: config.staticDir ?? null,
        authEnabled: Boolean(config.authToken),
        basePath: config.basePath || '/',
        timestamp: new Date().toISOString()
      })
    );
  }

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;

    if (config.logLevel !== 'silent') {
      console.log(
        JSON.stringify({
          level: 'info',
          type: 'server_stopping',
          signal,
          timestamp: new Date().toISOString()
        })
      );
    }

    const timer = setTimeout(() => {
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    timer.unref();

    instance
      .close()
      .then(() => {
        clearTimeout(timer);
        process.exit(0);
      })
      .catch((error) => {
        console.error(
          JSON.stringify({
            level: 'error',
            type: 'server_shutdown_error',
            message: error instanceof Error ? error.message : String(error),
            timestamp: new Date().toISOString()
          })
        );
        clearTimeout(timer);
        process.exit(1);
      });
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
};

main().catch((error) => {
  console.error(
    JSON.stringify({
      level: 'error',
      type: 'server_startup_failed',
      message: error instanceof Error ? error.message : String(error),
      timestamp: new Date().toISOString()
    })
  );
  process.exit(1);
});
