import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { DiagramBackend } from './backend.js';
import { createDraftcubeMcpServer } from './server.js';

/** Configuration options for {@link createMcpHttpHandler}. */
export interface CreateMcpHttpHandlerOptions {
  backend: DiagramBackend;
  enableJsonResponse?: boolean;
  name?: string;
  version?: string;
}

/** Web Standard HTTP handler signature compatible with Hono, Fetch, and Node adapters. */
export type McpHttpHandler = (request: Request) => Promise<Response>;

/**
 * Creates a stateless Web Standard Streamable HTTP handler for mounting
 * the Draftcube MCP server at `/mcp` inside `@draftcube/server`.
 *
 * @param options - Backend and transport options.
 * @returns Async `(request: Request) => Promise<Response>` handler.
 */
export const createMcpHttpHandler = (options: CreateMcpHttpHandlerOptions): McpHttpHandler => {
  const enableJsonResponse = options.enableJsonResponse ?? true;

  return async (request: Request): Promise<Response> => {
    // Stateless WebStandardStreamableHTTPServerTransport handles one request per instance.
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse
    });

    const server = createDraftcubeMcpServer({
      backend: options.backend,
      ...(options.name !== undefined ? { name: options.name } : {}),
      ...(options.version !== undefined ? { version: options.version } : {})
    });

    await server.connect(transport);

    let response: Response;
    try {
      response = await transport.handleRequest(request);
    } catch (error) {
      await server.close().catch(() => undefined);
      throw error;
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('text/event-stream')) {
      await server.close().catch(() => undefined);
    }

    return response;
  };
};
