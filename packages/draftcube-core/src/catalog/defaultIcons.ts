export interface CoreIconDefinition {
  id: string;
  name: string;
  category: 'compute' | 'data' | 'network' | 'client' | 'security' | 'observability';
  keywords: readonly string[];
  accentColor: string;
  /** Compact monochrome glyph badge label rendered on top of the isometric block in headless SVG exports. */
  glyph: string;
}

/**
 * Built-in MIT-licensed core icon catalog referenced by stable IDs (e.g. `core:server`)
 * so diagrams avoid embedding large base64 icon payloads on every save.
 */
export const CORE_ICONS: ReadonlyArray<CoreIconDefinition> = [
  {
    id: 'core:server',
    name: 'Server',
    category: 'compute',
    keywords: ['server', 'host', 'backend', 'api', 'service', 'node'],
    accentColor: '#3b82f6',
    glyph: 'SRV'
  },
  {
    id: 'core:container',
    name: 'Container',
    category: 'compute',
    keywords: ['container', 'docker', 'pod', 'k8s', 'kubernetes', 'microservice'],
    accentColor: '#0ea5e9',
    glyph: 'CTR'
  },
  {
    id: 'core:function',
    name: 'Function',
    category: 'compute',
    keywords: ['function', 'lambda', 'serverless', 'faas', 'edge'],
    accentColor: '#f59e0b',
    glyph: 'FN'
  },
  {
    id: 'core:worker',
    name: 'Worker',
    category: 'compute',
    keywords: ['worker', 'job', 'batch', 'cron', 'consumer', 'agent'],
    accentColor: '#8b5cf6',
    glyph: 'WRK'
  },
  {
    id: 'core:database',
    name: 'Database',
    category: 'data',
    keywords: ['database', 'db', 'sql', 'postgres', 'mysql', 'rds', 'store'],
    accentColor: '#10b981',
    glyph: 'DB'
  },
  {
    id: 'core:cache',
    name: 'Cache',
    category: 'data',
    keywords: ['cache', 'redis', 'memcached', 'memory', 'kv'],
    accentColor: '#ef4444',
    glyph: 'CCH'
  },
  {
    id: 'core:queue',
    name: 'Queue',
    category: 'data',
    keywords: ['queue', 'kafka', 'rabbitmq', 'sqs', 'broker', 'stream', 'pubsub', 'event'],
    accentColor: '#ec4899',
    glyph: 'MQ'
  },
  {
    id: 'core:storage',
    name: 'Object Storage',
    category: 'data',
    keywords: ['storage', 'bucket', 's3', 'blob', 'disk', 'volume', 'files'],
    accentColor: '#14b8a6',
    glyph: 'OBJ'
  },
  {
    id: 'core:gateway',
    name: 'API Gateway',
    category: 'network',
    keywords: ['gateway', 'api', 'ingress', 'proxy', 'router', 'edge'],
    accentColor: '#6366f1',
    glyph: 'GW'
  },
  {
    id: 'core:load-balancer',
    name: 'Load Balancer',
    category: 'network',
    keywords: ['load', 'balancer', 'lb', 'alb', 'nlb', 'nginx', 'traefik', 'caddy'],
    accentColor: '#2563eb',
    glyph: 'LB'
  },
  {
    id: 'core:network',
    name: 'Network',
    category: 'network',
    keywords: ['network', 'vpc', 'subnet', 'dns', 'cdn', 'mesh', 'internet'],
    accentColor: '#0284c7',
    glyph: 'NET'
  },
  {
    id: 'core:firewall',
    name: 'Firewall',
    category: 'security',
    keywords: ['firewall', 'waf', 'security', 'acl', 'policy'],
    accentColor: '#dc2626',
    glyph: 'WAF'
  },
  {
    id: 'core:shield',
    name: 'Auth / Identity',
    category: 'security',
    keywords: ['auth', 'oauth', 'oidc', 'iam', 'identity', 'vault', 'kms', 'secret'],
    accentColor: '#b91c1c',
    glyph: 'IAM'
  },
  {
    id: 'core:user',
    name: 'User',
    category: 'client',
    keywords: ['user', 'actor', 'person', 'developer', 'operator', 'client'],
    accentColor: '#475569',
    glyph: 'USR'
  },
  {
    id: 'core:browser',
    name: 'Web App',
    category: 'client',
    keywords: ['browser', 'web', 'frontend', 'spa', 'pwa', 'ui', 'dashboard'],
    accentColor: '#334155',
    glyph: 'WEB'
  },
  {
    id: 'core:mobile',
    name: 'Mobile Client',
    category: 'client',
    keywords: ['mobile', 'ios', 'android', 'app', 'device'],
    accentColor: '#64748b',
    glyph: 'MOB'
  },
  {
    id: 'core:monitoring',
    name: 'Observability',
    category: 'observability',
    keywords: ['monitoring', 'metrics', 'logs', 'tracing', 'prometheus', 'grafana', 'otel'],
    accentColor: '#059669',
    glyph: 'OBS'
  },
  {
    id: 'core:cube',
    name: 'Generic Block',
    category: 'compute',
    keywords: ['cube', 'block', 'component', 'module', 'generic'],
    accentColor: '#64748b',
    glyph: 'BLK'
  }
];

const CORE_ICON_MAP = new Map<string, CoreIconDefinition>(
  CORE_ICONS.map((icon) => [icon.id, icon])
);

/**
 * Looks up a built-in core icon definition by its stable catalog ID.
 *
 * @param id - Catalog icon ID (e.g. `'core:server'`).
 * @returns Matching icon definition or `undefined`.
 */
export const getCoreIcon = (id: string): CoreIconDefinition | undefined => {
  return CORE_ICON_MAP.get(id);
};

/**
 * Searches the built-in core icon catalog by free-text query and optional category.
 *
 * @param query - Optional case-insensitive search term matched against ID, name, and keywords.
 * @param category - Optional category filter.
 * @returns Array of matching `CoreIconDefinition` entries.
 */
export const searchCoreIcons = (
  query?: string,
  category?: CoreIconDefinition['category']
): CoreIconDefinition[] => {
  const normalized = query?.trim().toLowerCase() ?? '';
  return CORE_ICONS.filter((icon) => {
    if (category && icon.category !== category) {
      return false;
    }
    if (!normalized) {
      return true;
    }
    return (
      icon.id.toLowerCase().includes(normalized) ||
      icon.name.toLowerCase().includes(normalized) ||
      icon.category.toLowerCase().includes(normalized) ||
      icon.keywords.some((kw) => kw.includes(normalized))
    );
  });
};
