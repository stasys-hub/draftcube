import type { AddressInfo } from 'node:net';
import { createMcpHttpHandler } from '@draftcube/mcp';
import { createAdaptorServer, type ServerType } from '@hono/node-server';
import type { Hono } from 'hono';
import { createServerApp } from './app.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import { ServerMcpBackend } from './mcpBridge.js';
import { FileSystemPackManager, type PackManager } from './packs/packManager.js';
import { FileSystemStorage, type StorageDriver } from './storage/fsStorage.js';
import { LiveSyncHub } from './ws/hub.js';

/** Options accepted by `startServer`. */
export interface StartServerOptions extends Partial<ServerConfig> {
  /** Custom storage driver (defaults to `FileSystemStorage(dataDir)`). */
  storage?: StorageDriver;
  /** Custom icon pack manager (defaults to `FileSystemPackManager({ dataDir })`). */
  packManager?: PackManager;
  /** Suppresses HTTP request log lines when `true`. */
  silent?: boolean;
  /** Service version reported by `/healthz`. */
  version?: string;
  /** Optional Streamable HTTP MCP request handler mounted on `/mcp` (defaults to built-in `@draftcube/mcp` handler). */
  mcpHandler?: (req: Request) => Promise<Response>;
  /** Set to `false` to disable the built-in Streamable HTTP `/mcp` endpoint. */
  enableMcp?: boolean;
  /** Optional structured log sink. */
  logger?: (entry: Record<string, unknown>) => void;
}

/** Running server handle returned by `startServer`. */
export interface ServerInstance {
  /** Underlying Node HTTP server instance. */
  server: ServerType;
  /** Configured Hono application. */
  app: Hono;
  /** Active storage driver. */
  storage: StorageDriver;
  /** Active icon pack manager. */
  packManager: PackManager;
  /** Active WebSocket live sync hub. */
  hub: LiveSyncHub;
  /** Bound TCP port. */
  port: number;
  /** Bound host interface. */
  host: string;
  /** Base HTTP URL for the running server (suitable for tests and local clients). */
  url: string;
  /** Gracefully closes all WebSocket clients and stops the HTTP server. */
  close: () => Promise<void>;
}

/**
 * Starts the Draftcube HTTP + WebSocket server and resolves once listening.
 *
 * @param options - Server configuration and optional overrides for storage, MCP, or logging.
 * @returns Running `ServerInstance` with a graceful `close()` method.
 */
export const startServer = async (options: StartServerOptions = {}): Promise<ServerInstance> => {
  const defaults = loadServerConfig({});
  const port = options.port ?? defaults.port;
  const host = options.host ?? defaults.host;
  const dataDir = options.dataDir ?? defaults.dataDir;
  const staticDir = options.staticDir ?? defaults.staticDir;
  const authToken = options.authToken ?? defaults.authToken;
  const corsOrigins = options.corsOrigins ?? defaults.corsOrigins;
  const maxBodyBytes = options.maxBodyBytes ?? defaults.maxBodyBytes;
  const basePath = options.basePath ?? defaults.basePath;
  const logLevel = options.logLevel ?? defaults.logLevel;

  const storage = options.storage ?? new FileSystemStorage(dataDir);
  const packManager = options.packManager ?? new FileSystemPackManager({ dataDir });
  const hub = new LiveSyncHub({
    ...(authToken ? { authToken } : {}),
    basePath
  });

  const mcpHandler =
    options.mcpHandler ??
    (options.enableMcp === false
      ? undefined
      : createMcpHttpHandler({ backend: new ServerMcpBackend(storage, hub, packManager) }));

  const app = createServerApp({
    storage,
    packManager,
    hub,
    ...(authToken ? { authToken } : {}),
    corsOrigins,
    maxBodyBytes,
    basePath,
    ...(staticDir ? { staticDir } : {}),
    ...(options.version ? { version: options.version } : {}),
    logLevel,
    ...(options.silent !== undefined ? { silent: options.silent } : {}),
    ...(mcpHandler ? { mcpHandler } : {}),
    ...(options.logger ? { logger: options.logger } : {})
  });

  const server = createAdaptorServer({
    fetch: app.fetch
  });

  server.on('upgrade', (request, socket, head) => {
    hub.handleUpgrade(request, socket, head);
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });

  const address = server.address();
  const boundPort = address && typeof address === 'object' ? (address as AddressInfo).port : port;
  const clientHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const url = `http://${clientHost}:${boundPort}${basePath}`;

  let closingPromise: Promise<void> | null = null;
  const close = (): Promise<void> => {
    if (closingPromise) {
      return closingPromise;
    }
    closingPromise = (async () => {
      await hub.close();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    })();
    return closingPromise;
  };

  return {
    server,
    app,
    storage,
    packManager,
    hub,
    port: boundPort,
    host,
    url,
    close
  };
};
