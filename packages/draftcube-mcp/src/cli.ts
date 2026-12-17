#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type DiagramBackend, LocalDirectoryBackend, RemoteServerBackend } from './backend.js';
import { createDraftcubeMcpServer } from './server.js';

const createBackendFromEnv = (): DiagramBackend => {
  const serverUrl = process.env.DRAFTCUBE_SERVER_URL?.trim();
  if (serverUrl) {
    const authToken = process.env.DRAFTCUBE_AUTH_TOKEN?.trim();
    return new RemoteServerBackend({
      baseUrl: serverUrl,
      ...(authToken ? { authToken } : {})
    });
  }

  const dataDir = process.env.DRAFTCUBE_DATA_DIR?.trim() || './data';
  return new LocalDirectoryBackend(dataDir);
};

const main = async (): Promise<void> => {
  const backend = createBackendFromEnv();
  const server = createDraftcubeMcpServer({ backend });
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    await server.close().catch(() => undefined);
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });

  await server.connect(transport);
};

main().catch((error: unknown) => {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  console.error(`draftcube-mcp fatal error: ${message}`);
  process.exit(1);
});
