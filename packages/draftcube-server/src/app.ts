import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createEmptyDiagram,
  type DiagramDocument,
  diagramDocumentSchema,
  exportDiagramToSvg,
  SCHEMA_VERSION,
  type SvgExportOptions,
  safeIdSchema,
  validateDiagram
} from '@draftcube/core';
import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { type LogLevel, normalizeBasePath } from './config.js';
import {
  FileSystemPackManager,
  PackFetchError,
  type PackManager,
  UnknownCuratedPackError
} from './packs/packManager.js';
import {
  FileSystemStorage,
  InvalidIdError,
  iconAssetPayloadSchema,
  RevisionConflictError,
  type StorageDriver
} from './storage/fsStorage.js';
import { type LiveSyncHub, verifyBearerToken } from './ws/hub.js';

const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const DEFAULT_VERSION = '0.1.0';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

/** Options accepted by `createServerApp`. */
export interface ServerAppOptions {
  /** Storage driver used to persist diagrams and custom icon assets. */
  storage: StorageDriver;
  /** Optional icon pack manager used by `/api/packs*` endpoints. */
  packManager?: PackManager;
  /** Optional WebSocket hub used to broadcast live sync events. */
  hub?: LiveSyncHub;
  /** Optional Bearer token protecting `/api/*` and `/mcp` endpoints. */
  authToken?: string;
  /** Allowed CORS origins (`['*']` allows any origin). */
  corsOrigins?: string[];
  /** Maximum request payload size in bytes (defaults to 5 MiB). */
  maxBodyBytes?: number;
  /** Optional URL prefix under which the app is mounted (for example `/draftcube`). */
  basePath?: string;
  /** Optional path to a built SPA directory served for non-API routes. */
  staticDir?: string;
  /** Service version reported by `/healthz`. */
  version?: string;
  /** Log level (`silent` disables request logging). */
  logLevel?: LogLevel;
  /** Convenience flag to suppress structured request logs (useful in tests). */
  silent?: boolean;
  /** Optional Streamable HTTP MCP handler mounted on `/mcp`. */
  mcpHandler?: (req: Request) => Promise<Response>;
  /** Optional structured log sink (defaults to `console.log(JSON.stringify(entry))`). */
  logger?: (entry: Record<string, unknown>) => void;
}

const createDiagramShorthandSchema = z
  .object({
    id: safeIdSchema.optional(),
    title: z.string().min(1).max(200),
    description: z.string().optional()
  })
  .strict();

const svgQuerySchema = z.object({
  viewId: z.string().min(1).optional(),
  padding: z.coerce.number().finite().min(0).max(500).optional(),
  background: z.string().min(1).optional(),
  showGrid: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  tileSize: z.coerce.number().finite().positive().max(512).optional(),
  theme: z.enum(['light', 'dark']).optional()
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJsonBody = async (
  c: Context
): Promise<{ ok: true; data: unknown } | { ok: false; response: Response }> => {
  try {
    const data: unknown = await c.req.json();
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      response: c.json({ error: 'Invalid JSON request body.' }, 400)
    };
  }
};

const parseSafeIdParam = (
  c: Context,
  label: string
): { ok: true; id: string } | { ok: false; response: Response } => {
  const rawId = c.req.param('id') ?? '';
  let decodedId = rawId;
  try {
    decodedId = decodeURIComponent(rawId);
  } catch {
    return {
      ok: false,
      response: c.json({ error: `Invalid ${label} ID.` }, 400)
    };
  }

  const parsed = safeIdSchema.safeParse(decodedId);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json(
        {
          error: `Invalid ${label} ID.`,
          issues: parsed.error.issues
        },
        400
      )
    };
  }
  return { ok: true, id: parsed.data };
};

const parseExpectedRevision = (
  c: Context
): { ok: true; revision: number | undefined } | { ok: false; response: Response } => {
  const raw = c.req.query('expectedRevision') ?? c.req.header('x-expected-revision');
  if (raw === undefined || raw === '') {
    return { ok: true, revision: undefined };
  }
  const parsed = z.coerce.number().int().nonnegative().safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      response: c.json({ error: 'Invalid expectedRevision value.' }, 400)
    };
  }
  return { ok: true, revision: parsed.data };
};

const bodySizeLimitMiddleware = (maxBodyBytes: number): MiddlewareHandler => {
  return async (c, next) => {
    const method = c.req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      await next();
      return;
    }

    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader !== undefined) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
        return c.json({ error: 'Payload Too Large' }, 413);
      }
    }

    // Also enforce byte cap on chunked or un-lengthed bodies without consuming the downstream stream.
    const body = c.req.raw.clone().body;
    if (body) {
      const reader = body.getReader();
      let totalBytes = 0;
      try {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) {
            break;
          }
          totalBytes += chunk.value.byteLength;
          if (totalBytes > maxBodyBytes) {
            await reader.cancel();
            return c.json({ error: 'Payload Too Large' }, 413);
          }
        }
      } finally {
        reader.releaseLock();
      }
    }

    await next();
    return;
  };
};

const bearerAuthMiddleware = (authToken: string): MiddlewareHandler => {
  return async (c, next) => {
    const authHeader = c.req.header('authorization');
    const match = authHeader ? /^Bearer\s+(.+)$/i.exec(authHeader.trim()) : null;
    const candidate = match?.[1]?.trim();

    if (!verifyBearerToken(authToken, candidate)) {
      c.header('WWW-Authenticate', 'Bearer');
      return c.json({ error: 'Unauthorized' }, 401);
    }

    await next();
    return;
  };
};

const getMimeType = (filePath: string): string => {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
};

const createStaticMiddleware = (resolvedStaticDir: string): MiddlewareHandler => {
  const indexHtmlPath = path.join(resolvedStaticDir, 'index.html');

  return async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      await next();
      return;
    }

    const requestPath = c.req.path;
    if (
      requestPath.startsWith('/api/') ||
      requestPath === '/api' ||
      requestPath.startsWith('/ws/') ||
      requestPath === '/mcp' ||
      requestPath.startsWith('/mcp/') ||
      requestPath === '/healthz' ||
      requestPath === '/readyz'
    ) {
      await next();
      return;
    }

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(requestPath);
    } catch {
      return c.json({ error: 'Invalid path' }, 400);
    }

    const relativePath = decodedPath.replace(/^\/+/, '');
    const candidatePath = relativePath
      ? path.resolve(resolvedStaticDir, relativePath)
      : indexHtmlPath;

    if (
      candidatePath !== resolvedStaticDir &&
      !candidatePath.startsWith(`${resolvedStaticDir}${path.sep}`)
    ) {
      return c.json({ error: 'Forbidden' }, 403);
    }

    const serveFile = async (targetPath: string, isFallback: boolean): Promise<Response | null> => {
      try {
        const stat = await fs.stat(targetPath);
        if (!stat.isFile()) {
          return null;
        }
        const bytes = await fs.readFile(targetPath);
        const headers = new Headers();
        headers.set('Content-Type', getMimeType(targetPath));
        headers.set('Content-Length', String(bytes.byteLength));
        headers.set('X-Content-Type-Options', 'nosniff');
        headers.set(
          'Cache-Control',
          isFallback || targetPath.endsWith('.html')
            ? 'no-cache'
            : 'public, max-age=31536000, immutable'
        );
        return new Response(c.req.method === 'HEAD' ? null : new Uint8Array(bytes), {
          status: 200,
          headers
        });
      } catch {
        return null;
      }
    };

    const directResponse = await serveFile(candidatePath, false);
    if (directResponse) {
      return directResponse;
    }

    // Do not serve SPA fallback for missing asset requests that include a file extension.
    if (path.extname(relativePath)) {
      return c.json({ error: 'Not Found' }, 404);
    }

    const fallbackResponse = await serveFile(indexHtmlPath, true);
    if (fallbackResponse) {
      return fallbackResponse;
    }

    await next();
    return;
  };
};

/**
 * Creates the configured Hono application for `@draftcube/server`.
 *
 * @param options - Storage driver, optional WS hub, auth, CORS, body limit, and static SPA settings.
 * @returns Configured Hono application instance.
 */
export const createServerApp = (options: ServerAppOptions): Hono => {
  const {
    storage,
    packManager: providedPackManager,
    hub,
    authToken,
    corsOrigins = [],
    maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
    basePath: rawBasePath = '',
    staticDir,
    version = DEFAULT_VERSION,
    logLevel = 'info',
    silent = false,
    mcpHandler,
    logger = (entry) => console.log(JSON.stringify(entry))
  } = options;

  const basePath = normalizeBasePath(rawBasePath);
  const startedAtMs = Date.now();
  const packManager =
    providedPackManager ??
    (storage instanceof FileSystemStorage
      ? new FileSystemPackManager({ dataDir: storage.getRootDir() })
      : undefined);

  const root = new Hono();

  if (!silent && logLevel !== 'silent') {
    root.use('*', async (c, next) => {
      const requestStart = Date.now();
      await next();
      logger({
        level: 'info',
        type: 'http_request',
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs: Date.now() - requestStart,
        timestamp: new Date().toISOString()
      });
    });
  }

  if (corsOrigins.length > 0) {
    const allowAll = corsOrigins.includes('*');
    root.use(
      '*',
      cors({
        origin: allowAll ? '*' : (origin) => (corsOrigins.includes(origin) ? origin : null),
        allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'Authorization']
      })
    );
  }

  root.use('*', bodySizeLimitMiddleware(maxBodyBytes));

  const routes = new Hono();

  routes.get('/healthz', (c) => {
    return c.json({
      status: 'ok',
      uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
      version
    });
  });

  routes.get('/readyz', async (c) => {
    const ready = await storage.isReady();
    if (!ready) {
      return c.json({ status: 'not_ready' }, 503);
    }
    return c.json({ status: 'ready' });
  });

  if (authToken) {
    const authGuard = bearerAuthMiddleware(authToken);
    routes.use('/api/*', authGuard);
    routes.use('/mcp', authGuard);
    routes.use('/mcp/*', authGuard);
  }

  routes.get('/api/storage/status', (c) => {
    return c.json({
      enabled: true,
      schemaVersion: SCHEMA_VERSION,
      authRequired: Boolean(authToken)
    });
  });

  routes.get('/api/diagrams', async (c) => {
    const diagrams = await storage.listDiagrams();
    return c.json({ diagrams });
  });

  routes.post('/api/diagrams', async (c) => {
    const parsedJson = await parseJsonBody(c);
    if (!parsedJson.ok) {
      return parsedJson.response;
    }

    const rawBody = parsedJson.data;
    const body =
      isPlainObject(rawBody) && 'document' in rawBody && isPlainObject(rawBody.document)
        ? rawBody.document
        : rawBody;
    let documentToSave: DiagramDocument | undefined;

    if (isPlainObject(body) && !('views' in body)) {
      const shorthand = createDiagramShorthandSchema.safeParse(body);
      if (shorthand.success) {
        const empty = createEmptyDiagram(shorthand.data.title, shorthand.data.id);
        documentToSave = shorthand.data.description
          ? { ...empty, description: shorthand.data.description }
          : empty;
      }
    }

    if (!documentToSave) {
      const parsedDoc = diagramDocumentSchema.safeParse(body);
      if (!parsedDoc.success) {
        return c.json(
          {
            error: 'Invalid diagram document.',
            issues: parsedDoc.error.issues
          },
          400
        );
      }
      documentToSave = parsedDoc.data;
    }

    const id = documentToSave.id ?? `diagram-${randomUUID().slice(0, 8)}`;
    const existing = await storage.getDiagram(id);
    if (existing) {
      return c.json({ error: `Diagram "${id}" already exists.` }, 409);
    }

    try {
      const record = await storage.saveDiagram(id, documentToSave, 0);
      hub?.broadcastSync(record);
      return c.json(record, 201);
    } catch (error) {
      if (error instanceof RevisionConflictError) {
        return c.json({ error: error.message }, 409);
      }
      if (error instanceof InvalidIdError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  routes.get('/api/diagrams/:id', async (c) => {
    const idResult = parseSafeIdParam(c, 'diagram');
    if (!idResult.ok) {
      return idResult.response;
    }

    const record = await storage.getDiagram(idResult.id);
    if (!record) {
      return c.json({ error: 'Diagram not found.' }, 404);
    }
    return c.json(record);
  });

  routes.put('/api/diagrams/:id', async (c) => {
    const idResult = parseSafeIdParam(c, 'diagram');
    if (!idResult.ok) {
      return idResult.response;
    }

    const expectedRev = parseExpectedRevision(c);
    if (!expectedRev.ok) {
      return expectedRev.response;
    }

    const parsedJson = await parseJsonBody(c);
    if (!parsedJson.ok) {
      return parsedJson.response;
    }

    const rawBody = parsedJson.data;
    const candidateDoc =
      isPlainObject(rawBody) && 'document' in rawBody && isPlainObject(rawBody.document)
        ? rawBody.document
        : rawBody;
    const parsedDoc = diagramDocumentSchema.safeParse(candidateDoc);
    if (!parsedDoc.success) {
      return c.json(
        {
          error: 'Invalid diagram document.',
          issues: parsedDoc.error.issues
        },
        400
      );
    }

    try {
      const record = await storage.saveDiagram(idResult.id, parsedDoc.data, expectedRev.revision);
      hub?.broadcastSync(record);
      return c.json(record);
    } catch (error) {
      if (error instanceof RevisionConflictError) {
        return c.json({ error: error.message }, 409);
      }
      if (error instanceof InvalidIdError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }
  });

  routes.delete('/api/diagrams/:id', async (c) => {
    const idResult = parseSafeIdParam(c, 'diagram');
    if (!idResult.ok) {
      return idResult.response;
    }

    const deleted = await storage.deleteDiagram(idResult.id);
    if (!deleted) {
      return c.json({ error: 'Diagram not found.' }, 404);
    }
    hub?.broadcastDeleted(idResult.id);
    return c.body(null, 204);
  });

  routes.get('/api/diagrams/:id/svg', async (c) => {
    const idResult = parseSafeIdParam(c, 'diagram');
    if (!idResult.ok) {
      return idResult.response;
    }

    const record = await storage.getDiagram(idResult.id);
    if (!record) {
      return c.json({ error: 'Diagram not found.' }, 404);
    }

    const queryResult = svgQuerySchema.safeParse(c.req.query());
    if (!queryResult.success) {
      return c.json(
        {
          error: 'Invalid SVG export query parameters.',
          issues: queryResult.error.issues
        },
        400
      );
    }

    const svgOptions: SvgExportOptions = {
      ...(queryResult.data.viewId ? { viewId: queryResult.data.viewId } : {}),
      ...(queryResult.data.padding !== undefined ? { padding: queryResult.data.padding } : {}),
      ...(queryResult.data.background ? { background: queryResult.data.background } : {}),
      ...(queryResult.data.showGrid !== undefined ? { showGrid: queryResult.data.showGrid } : {}),
      ...(queryResult.data.tileSize !== undefined ? { tileSize: queryResult.data.tileSize } : {}),
      ...(queryResult.data.theme ? { theme: queryResult.data.theme } : {})
    };

    try {
      const svg = exportDiagramToSvg(record.document, svgOptions);
      return c.body(svg, 200, {
        'Content-Type': 'image/svg+xml; charset=utf-8'
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to render diagram SVG.';
      return c.json({ error: message }, 404);
    }
  });

  routes.get('/api/diagrams/:id/validate', async (c) => {
    const idResult = parseSafeIdParam(c, 'diagram');
    if (!idResult.ok) {
      return idResult.response;
    }

    const record = await storage.getDiagram(idResult.id);
    if (!record) {
      return c.json({ error: 'Diagram not found.' }, 404);
    }

    const issues = validateDiagram(record.document);
    const valid = !issues.some((issue) => issue.severity === 'error');
    return c.json({ valid, issues });
  });

  routes.get('/api/icons', async (c) => {
    const icons = await storage.listAssets();
    return c.json({ icons });
  });

  routes.put('/api/icons/:id', async (c) => {
    const idResult = parseSafeIdParam(c, 'icon');
    if (!idResult.ok) {
      return idResult.response;
    }

    const parsedJson = await parseJsonBody(c);
    if (!parsedJson.ok) {
      return parsedJson.response;
    }

    const parsedAsset = iconAssetPayloadSchema.safeParse(parsedJson.data);
    if (!parsedAsset.success) {
      return c.json(
        {
          error: 'Invalid icon payload.',
          issues: parsedAsset.error.issues
        },
        400
      );
    }

    const saved = await storage.saveAsset(idResult.id, parsedAsset.data);
    return c.json(saved);
  });

  routes.delete('/api/icons/:id', async (c) => {
    const idResult = parseSafeIdParam(c, 'icon');
    if (!idResult.ok) {
      return idResult.response;
    }

    const deleted = await storage.deleteAsset(idResult.id);
    if (!deleted) {
      return c.json({ error: 'Icon not found.' }, 404);
    }
    return c.body(null, 204);
  });

  routes.get('/api/packs', async (c) => {
    if (!packManager) {
      return c.json({ error: 'Icon pack manager is not configured.' }, 503);
    }
    const packs = await packManager.listPacks();
    return c.json({ packs });
  });

  routes.get('/api/packs/:id', async (c) => {
    if (!packManager) {
      return c.json({ error: 'Icon pack manager is not configured.' }, 503);
    }
    const idResult = parseSafeIdParam(c, 'pack');
    if (!idResult.ok) {
      return idResult.response;
    }

    const pack = await packManager.getInstalledPack(idResult.id);
    if (!pack) {
      return c.json({ error: 'Icon pack not found.' }, 404);
    }
    return c.json(pack);
  });

  routes.post('/api/packs/:id/install', async (c) => {
    if (!packManager) {
      return c.json({ error: 'Icon pack manager is not configured.' }, 503);
    }
    const idResult = parseSafeIdParam(c, 'pack');
    if (!idResult.ok) {
      return idResult.response;
    }

    try {
      const installed = await packManager.installCuratedPack(idResult.id);
      return c.json(installed, 201);
    } catch (error) {
      if (error instanceof UnknownCuratedPackError) {
        return c.json({ error: error.message }, 404);
      }
      if (error instanceof InvalidIdError) {
        return c.json({ error: error.message }, 400);
      }
      if (error instanceof PackFetchError) {
        return c.json({ error: error.message }, 502);
      }
      throw error;
    }
  });

  routes.delete('/api/packs/:id', async (c) => {
    if (!packManager) {
      return c.json({ error: 'Icon pack manager is not configured.' }, 503);
    }
    const idResult = parseSafeIdParam(c, 'pack');
    if (!idResult.ok) {
      return idResult.response;
    }

    const deleted = await packManager.removePack(idResult.id);
    if (!deleted) {
      return c.json({ error: 'Icon pack not found.' }, 404);
    }
    return c.body(null, 204);
  });

  if (mcpHandler) {
    routes.all('/mcp', (c) => mcpHandler(c.req.raw));
  }

  if (staticDir) {
    const resolvedStaticDir = path.resolve(staticDir);
    if (existsSync(resolvedStaticDir) && statSync(resolvedStaticDir).isDirectory()) {
      routes.use('*', createStaticMiddleware(resolvedStaticDir));
    }
  }

  if (basePath) {
    // Keep container health probes working at root even when BASE_PATH is configured.
    root.get('/healthz', (c) => {
      return c.json({
        status: 'ok',
        uptimeSeconds: Math.floor((Date.now() - startedAtMs) / 1000),
        version
      });
    });
    root.get('/readyz', async (c) => {
      const ready = await storage.isReady();
      return ready ? c.json({ status: 'ready' }) : c.json({ status: 'not_ready' }, 503);
    });
    root.route(basePath, routes);
  } else {
    root.route('/', routes);
  }

  return root;
};
