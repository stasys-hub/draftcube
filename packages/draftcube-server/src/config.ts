import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Supported structured log verbosity levels. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

/** Typed runtime configuration for `@draftcube/server`. */
export interface ServerConfig {
  /** TCP port to bind (`0` selects an ephemeral port). */
  port: number;
  /** Interface host to bind. */
  host: string;
  /** Directory path used to persist diagrams and custom icons. */
  dataDir: string;
  /** Optional directory containing the built static SPA (`index.html` and assets). */
  staticDir?: string;
  /** Optional Bearer token protecting `/api/*` and `/mcp` endpoints. */
  authToken?: string;
  /** Allowed CORS origins (`*` permits any origin). */
  corsOrigins: string[];
  /** Maximum accepted request payload size in bytes. */
  maxBodyBytes: number;
  /** Optional URL mount prefix (for example `/draftcube`). */
  basePath: string;
  /** Minimum log level emitted by the server logger. */
  logLevel: LogLevel;
}

const DEFAULT_PORT = 3000;
const DEFAULT_HOST = '0.0.0.0';
const DEFAULT_DATA_DIR = './data';
const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;
const DEFAULT_LOG_LEVEL: LogLevel = 'info';

const envSchema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(DEFAULT_PORT),
  HOST: z.string().trim().min(1).default(DEFAULT_HOST),
  DATA_DIR: z.string().trim().min(1).default(DEFAULT_DATA_DIR),
  STATIC_DIR: z.string().trim().optional(),
  AUTH_TOKEN: z.string().trim().optional(),
  CORS_ORIGINS: z.string().optional(),
  MAX_BODY_BYTES: z.coerce.number().int().positive().default(DEFAULT_MAX_BODY_BYTES),
  BASE_PATH: z.string().trim().default(''),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error', 'silent']).default(DEFAULT_LOG_LEVEL)
});

/**
 * Normalizes a URL base path so it either is empty or starts with `/` without a trailing slash.
 */
export const normalizeBasePath = (rawPath: string): string => {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed === '/') {
    return '';
  }
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.replace(/\/+$/, '');
};

const parseCorsOrigins = (rawOrigins: string | undefined): string[] => {
  if (!rawOrigins) {
    return [];
  }
  return rawOrigins
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
};

const DEFAULT_MONOREPO_STATIC_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../draftcube-app/build'
);

/**
 * Returns the sibling monorepo `draftcube-app/build` directory when it exists and
 * contains a built `index.html`, or `undefined` otherwise.
 */
export const detectDefaultStaticDir = (): string | undefined => {
  const indexPath = path.join(DEFAULT_MONOREPO_STATIC_DIR, 'index.html');
  return fs.existsSync(indexPath) ? DEFAULT_MONOREPO_STATIC_DIR : undefined;
};

export interface LoadServerConfigOptions {
  /** Override sibling `draftcube-app/build` auto-detection (primarily for deterministic tests). */
  detectStaticDir?: () => string | undefined;
}

/**
 * Loads and validates server configuration from environment variables.
 * When `STATIC_DIR` is unset, automatically detects a built sibling `draftcube-app/build`
 * directory if present (set `STATIC_DIR=none` to disable auto-detection).
 *
 * @param env - Environment variable map (defaults to `process.env`).
 * @param options - Optional overrides for static directory auto-detection.
 * @returns Validated `ServerConfig` object.
 * @throws {Error} When any environment variable fails schema validation.
 */
export const loadServerConfig = (
  env: NodeJS.ProcessEnv = process.env,
  options: LoadServerConfigOptions = {}
): ServerConfig => {
  const normalizedInput: Record<string, string | undefined> = {
    PORT: env.PORT === '' ? undefined : env.PORT,
    HOST: env.HOST === '' ? undefined : env.HOST,
    DATA_DIR: env.DATA_DIR === '' ? undefined : env.DATA_DIR,
    STATIC_DIR: env.STATIC_DIR === '' ? undefined : env.STATIC_DIR,
    AUTH_TOKEN: env.AUTH_TOKEN === '' ? undefined : env.AUTH_TOKEN,
    CORS_ORIGINS: env.CORS_ORIGINS,
    MAX_BODY_BYTES: env.MAX_BODY_BYTES === '' ? undefined : env.MAX_BODY_BYTES,
    BASE_PATH: env.BASE_PATH,
    LOG_LEVEL: env.LOG_LEVEL === '' ? undefined : env.LOG_LEVEL
  };

  const parsed = envSchema.parse(normalizedInput);
  const rawStaticDir = parsed.STATIC_DIR;
  const staticDirDisabled =
    rawStaticDir !== undefined &&
    (rawStaticDir.toLowerCase() === 'none' || rawStaticDir.toLowerCase() === 'false');
  const resolvedStaticDir = staticDirDisabled
    ? undefined
    : (rawStaticDir ?? (options.detectStaticDir ?? detectDefaultStaticDir)());

  return {
    port: parsed.PORT,
    host: parsed.HOST,
    dataDir: parsed.DATA_DIR,
    ...(resolvedStaticDir ? { staticDir: resolvedStaticDir } : {}),
    ...(parsed.AUTH_TOKEN ? { authToken: parsed.AUTH_TOKEN } : {}),
    corsOrigins: parseCorsOrigins(parsed.CORS_ORIGINS),
    maxBodyBytes: parsed.MAX_BODY_BYTES,
    basePath: normalizeBasePath(parsed.BASE_PATH),
    logLevel: parsed.LOG_LEVEL
  };
};
