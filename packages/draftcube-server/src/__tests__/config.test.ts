import { describe, expect, it } from 'vitest';
import { loadServerConfig, normalizeBasePath } from '../config.js';

describe('loadServerConfig', () => {
  it('applies secure defaults when env is empty', () => {
    const config = loadServerConfig({});
    expect(config).toEqual({
      port: 3000,
      host: '0.0.0.0',
      dataDir: './data',
      corsOrigins: [],
      maxBodyBytes: 5 * 1024 * 1024,
      basePath: '',
      logLevel: 'info'
    });
  });

  it('parses optional fields, CORS list, basePath normalization, and custom limits', () => {
    const config = loadServerConfig({
      PORT: '8080',
      HOST: '127.0.0.1',
      DATA_DIR: '/var/lib/draftcube',
      STATIC_DIR: '/app/public',
      AUTH_TOKEN: 'secret-123',
      CORS_ORIGINS: 'https://app.example.com, https://admin.example.com , ',
      MAX_BODY_BYTES: '1048576',
      BASE_PATH: 'draftcube/',
      LOG_LEVEL: 'debug'
    });

    expect(config).toEqual({
      port: 8080,
      host: '127.0.0.1',
      dataDir: '/var/lib/draftcube',
      staticDir: '/app/public',
      authToken: 'secret-123',
      corsOrigins: ['https://app.example.com', 'https://admin.example.com'],
      maxBodyBytes: 1048576,
      basePath: '/draftcube',
      logLevel: 'debug'
    });
  });

  it('normalizes edge-case base paths cleanly', () => {
    expect(normalizeBasePath('')).toBe('');
    expect(normalizeBasePath('/')).toBe('');
    expect(normalizeBasePath('sub/path/')).toBe('/sub/path');
    expect(normalizeBasePath('/sub/path///')).toBe('/sub/path');
  });
});
