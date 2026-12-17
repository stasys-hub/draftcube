import type { CustomIcon } from '@draftcube/core';
import {
  type RegisteredIconPack,
  registerIconPack,
  sanitizeSvgDataUrl,
  sanitizeSvgMarkup,
  unregisterIconPack
} from '@/services/iconPacks';
import {
  deleteStoredPack,
  INSTALLED_PACKS_STORAGE_KEY,
  putStoredPack,
  readStoredPacks
} from '@/services/packStorage';
import type { IconCatalogEntry } from '@/types/editor';

export { INSTALLED_PACKS_STORAGE_KEY };

const AUTH_TOKEN_STORAGE_KEY = 'draftcube-auth-token';

const GITHUB_CNI_TREE_ENDPOINTS = [
  {
    branch: 'master',
    treeUrl:
      'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/git/trees/master?recursive=1',
    rawBase: 'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/master'
  },
  {
    branch: 'main',
    treeUrl:
      'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/git/trees/main?recursive=1',
    rawBase: 'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main'
  }
] as const;

const GITHUB_CNI_SVG_API =
  'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg';
const GITHUB_CNI_README_URLS = [
  'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/master/README.md',
  'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/README.md',
  'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/README.md',
  'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/readme'
] as const;

const ICONIFY_API_HOSTS = [
  'https://api.iconify.design',
  'https://api.simplesvg.com',
  'https://api.unisvg.com'
] as const;
const ICONIFY_API_BASE = ICONIFY_API_HOSTS[0];
const MAX_LOCAL_GITHUB_ICONS = 150;
const LOCAL_FETCH_CONCURRENCY = 6;
const ICONIFY_SEARCH_LIMIT = 36;

/** Metadata describing a curated optional icon pack in Draftcube. */
export interface CuratedPackDefinition {
  id: string;
  name: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  sourceUrl: string;
  noDerivatives: boolean;
  description: string;
  accentColor: string;
}

/** Curated optional icon packs available in the in-app Pack Manager. */
export const CURATED_PACK_CATALOG: readonly CuratedPackDefinition[] = [
  {
    id: 'cloud-native-isometric',
    name: 'Cloud Native Isometric',
    license: 'CC BY-ND 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nd/4.0/',
    attribution: 'Florian Judith & Marie Dao',
    sourceUrl: 'https://github.com/fjudith/cloud-native-isometric-icons',
    noDerivatives: true,
    description: '3D isometric cloud-native, Kubernetes, and CI/CD architecture SVGs (unmodified).',
    accentColor: '#38bdf8'
  },
  {
    id: 'simple-icons-infra',
    name: 'Simple Icons — Infrastructure',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Simple Icons Contributors',
    sourceUrl: 'https://github.com/simple-icons/simple-icons',
    noDerivatives: false,
    description:
      'Popular database, container, queue, and cloud service brand SVGs in the public domain.',
    accentColor: '#a78bfa'
  },
  {
    id: 'open-tech-logos',
    name: 'Open Tech & Cloud Logos',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'SVG Porn / Iconify Logos',
    sourceUrl: 'https://github.com/gilbarbara/logos',
    noDerivatives: false,
    description: 'Full-color cloud provider and developer ecosystem logos (CC0-1.0).',
    accentColor: '#34d399'
  }
];

/** Allowlisted permissive Iconify collection prefixes. */
export type OpenIconifyPrefix =
  | 'simple-icons'
  | 'logos'
  | 'devicon'
  | 'carbon'
  | 'tabler'
  | 'lucide';

/** License and display metadata for an allowlisted Iconify collection. */
export interface OpenIconifySetMeta {
  name: string;
  license: string;
  licenseUrl: string;
}

/** Strict allowlist of verified permissive Iconify collections. */
export const OPEN_ICONIFY_SETS: Readonly<Record<OpenIconifyPrefix, OpenIconifySetMeta>> = {
  'simple-icons': {
    name: 'Simple Icons',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
  },
  logos: {
    name: 'SVG Logos',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/'
  },
  devicon: {
    name: 'Devicon',
    license: 'MIT',
    licenseUrl: 'https://opensource.org/licenses/MIT'
  },
  carbon: {
    name: 'IBM Carbon',
    license: 'Apache-2.0',
    licenseUrl: 'https://www.apache.org/licenses/LICENSE-2.0'
  },
  tabler: {
    name: 'Tabler Icons',
    license: 'MIT',
    licenseUrl: 'https://opensource.org/licenses/MIT'
  },
  lucide: {
    name: 'Lucide',
    license: 'ISC',
    licenseUrl: 'https://opensource.org/licenses/ISC'
  }
};

/** Typed Iconify search hit guaranteed to belong to an allowlisted permissive set. */
export interface IconifySearchResult {
  fullId: string;
  prefix: OpenIconifyPrefix;
  name: string;
  setName: string;
  license: string;
  licenseUrl: string;
  previewUrl: string;
  /** Sanitized inline SVG markup populated from Iconify's batched JSON endpoint when available. */
  svgMarkup?: string;
}

/** Options controlling dual-mode (server vs. local browser) pack operations. */
export interface PackServiceOptions {
  serverAvailable: boolean;
  fetchFn?: typeof fetch;
  baseUrl?: string;
}

interface CuratedIconSeed {
  slug: string;
  name: string;
  category: string;
  keywords: readonly string[];
}

const SIMPLE_ICONS_INFRA_SEEDS: readonly CuratedIconSeed[] = [
  {
    slug: 'postgresql',
    name: 'PostgreSQL',
    category: 'database',
    keywords: ['sql', 'postgres', 'db']
  },
  { slug: 'mysql', name: 'MySQL', category: 'database', keywords: ['sql', 'db', 'oracle'] },
  { slug: 'mongodb', name: 'MongoDB', category: 'database', keywords: ['nosql', 'document', 'db'] },
  { slug: 'redis', name: 'Redis', category: 'database', keywords: ['cache', 'kv', 'memory'] },
  {
    slug: 'elasticsearch',
    name: 'Elasticsearch',
    category: 'database',
    keywords: ['search', 'logs']
  },
  { slug: 'sqlite', name: 'SQLite', category: 'database', keywords: ['embedded', 'sql'] },
  { slug: 'docker', name: 'Docker', category: 'containers', keywords: ['container', 'oci'] },
  { slug: 'kubernetes', name: 'Kubernetes', category: 'containers', keywords: ['k8s', 'cluster'] },
  { slug: 'helm', name: 'Helm', category: 'containers', keywords: ['k8s', 'charts'] },
  { slug: 'terraform', name: 'Terraform', category: 'infra', keywords: ['iac', 'hashicorp'] },
  { slug: 'ansible', name: 'Ansible', category: 'infra', keywords: ['automation', 'playbook'] },
  { slug: 'nginx', name: 'NGINX', category: 'networking', keywords: ['proxy', 'ingress', 'web'] },
  { slug: 'traefikproxy', name: 'Traefik', category: 'networking', keywords: ['proxy', 'ingress'] },
  { slug: 'envoyproxy', name: 'Envoy', category: 'networking', keywords: ['mesh', 'proxy'] },
  {
    slug: 'apachekafka',
    name: 'Apache Kafka',
    category: 'messaging',
    keywords: ['stream', 'queue']
  },
  { slug: 'rabbitmq', name: 'RabbitMQ', category: 'messaging', keywords: ['amqp', 'queue'] },
  { slug: 'natsdotio', name: 'NATS', category: 'messaging', keywords: ['pubsub', 'queue'] },
  { slug: 'googlecloud', name: 'Google Cloud', category: 'cloud', keywords: ['gcp', 'cloud'] },
  { slug: 'cloudflare', name: 'Cloudflare', category: 'cloud', keywords: ['cdn', 'dns', 'edge'] },
  { slug: 'digitalocean', name: 'DigitalOcean', category: 'cloud', keywords: ['vps', 'cloud'] },
  {
    slug: 'prometheus',
    name: 'Prometheus',
    category: 'observability',
    keywords: ['metrics', 'monitoring']
  },
  {
    slug: 'grafana',
    name: 'Grafana',
    category: 'observability',
    keywords: ['dashboards', 'metrics']
  },
  {
    slug: 'opentelemetry',
    name: 'OpenTelemetry',
    category: 'observability',
    keywords: ['tracing', 'otel']
  },
  { slug: 'githubactions', name: 'GitHub Actions', category: 'cicd', keywords: ['pipeline', 'ci'] }
];

const OPEN_TECH_LOGOS_SEEDS: readonly CuratedIconSeed[] = [
  { slug: 'aws', name: 'AWS', category: 'cloud', keywords: ['amazon', 'cloud'] },
  { slug: 'google-cloud', name: 'Google Cloud', category: 'cloud', keywords: ['gcp', 'cloud'] },
  {
    slug: 'microsoft-azure',
    name: 'Microsoft Azure',
    category: 'cloud',
    keywords: ['azure', 'cloud']
  },
  { slug: 'cloudflare', name: 'Cloudflare', category: 'cloud', keywords: ['cdn', 'edge'] },
  { slug: 'docker-icon', name: 'Docker', category: 'containers', keywords: ['container', 'oci'] },
  { slug: 'kubernetes', name: 'Kubernetes', category: 'containers', keywords: ['k8s', 'cluster'] },
  { slug: 'postgresql', name: 'PostgreSQL', category: 'database', keywords: ['postgres', 'sql'] },
  { slug: 'redis', name: 'Redis', category: 'database', keywords: ['cache', 'memory'] },
  { slug: 'mongodb-icon', name: 'MongoDB', category: 'database', keywords: ['nosql', 'db'] },
  { slug: 'mysql-icon', name: 'MySQL', category: 'database', keywords: ['sql', 'db'] },
  { slug: 'kafka-icon', name: 'Kafka', category: 'messaging', keywords: ['stream', 'queue'] },
  { slug: 'rabbitmq-icon', name: 'RabbitMQ', category: 'messaging', keywords: ['amqp', 'queue'] },
  { slug: 'nginx', name: 'NGINX', category: 'networking', keywords: ['proxy', 'web'] },
  { slug: 'terraform-icon', name: 'Terraform', category: 'infra', keywords: ['iac', 'cloud'] },
  { slug: 'prometheus', name: 'Prometheus', category: 'observability', keywords: ['metrics'] },
  { slug: 'grafana', name: 'Grafana', category: 'observability', keywords: ['dashboards'] },
  {
    slug: 'nodejs-icon',
    name: 'Node.js',
    category: 'runtime',
    keywords: ['javascript', 'backend']
  },
  { slug: 'python', name: 'Python', category: 'runtime', keywords: ['backend', 'ml'] },
  { slug: 'typescript-icon', name: 'TypeScript', category: 'runtime', keywords: ['ts', 'js'] },
  { slug: 'react', name: 'React', category: 'frontend', keywords: ['ui', 'spa'] },
  { slug: 'graphql', name: 'GraphQL', category: 'api', keywords: ['api', 'schema'] },
  { slug: 'linux-tux', name: 'Linux', category: 'os', keywords: ['server', 'kernel'] }
];

const CURATED_PACK_MAP = new Map<string, CuratedPackDefinition>(
  CURATED_PACK_CATALOG.map((pack) => [pack.id, pack])
);

const resolveFetch = (fetchFn?: typeof fetch): typeof fetch => {
  const fn = fetchFn ?? globalThis.fetch;
  if (typeof fn !== 'function') {
    throw new Error('Fetch API is not available in this environment.');
  }
  return fn;
};

const normalizeBaseUrl = (baseUrl?: string): string => {
  return baseUrl ? baseUrl.replace(/\/+$/, '') : '';
};

const getStoredAuthToken = (): string | undefined => {
  if (typeof localStorage === 'undefined') {
    return undefined;
  }
  try {
    const raw = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY)?.trim();
    return raw && raw.length > 0 ? raw : undefined;
  } catch {
    return undefined;
  }
};

const buildServerHeaders = (includeJsonContentType: boolean): Record<string, string> => {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const token = getStoredAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
};

const extractErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  try {
    const body = (await response.json()) as { error?: unknown; message?: unknown };
    if (typeof body.error === 'string' && body.error.trim().length > 0) {
      return body.error;
    }
    if (typeof body.message === 'string' && body.message.trim().length > 0) {
      return body.message;
    }
  } catch {
    // Ignore non-JSON error bodies.
  }
  return response.statusText ? `${fallback} (${response.status} ${response.statusText})` : fallback;
};

const encodeSvgDataUrl = (svgMarkup: string): string => {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
};

/**
 * Validates that an unmodified CC BY-ND SVG contains `<svg` and has no active scripting
 * constructs, without rewriting or mutating the upstream SVG markup.
 */
const isSafeUnmodifiedSvg = (rawSvg: string): boolean => {
  if (!/<svg[\s>]/i.test(rawSvg)) {
    return false;
  }
  const unsafePattern = /<script[\s>]|<foreignObject[\s>]|<iframe[\s>]|javascript:|\son[a-z]+\s*=/i;
  return !unsafePattern.test(rawSvg);
};

const formatIconLabel = (slugOrFile: string): string => {
  const stem = slugOrFile.replace(/\.svg$/i, '').trim();
  const words = stem.split(/[-_]+/).filter((part) => part.length > 0);
  if (words.length === 0) {
    return 'Icon';
  }
  return words.map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
};

const toSafeSlug = (raw: string): string => {
  return (
    raw
      .replace(/\.svg$/i, '')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'icon'
  );
};

const decodeBase64Utf8 = (base64: string): string => {
  const normalized = base64.replace(/\s+/g, '');
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
};

const isAbortError = (error: unknown): boolean => {
  return (
    (error instanceof DOMException && error.name === 'AbortError') ||
    (error instanceof Error && error.name === 'AbortError')
  );
};

/**
 * Fetches an Iconify API path across official Iconify mirror hosts, retrying on
 * network failures (`Failed to fetch`), rate limits (`429`), or `5xx` responses.
 */
const fetchIconifyWithFallback = async (
  pathAndQuery: string,
  fetchFn: typeof fetch,
  signal?: AbortSignal
): Promise<Response> => {
  let lastError: unknown;
  let lastResponse: Response | undefined;

  for (const host of ICONIFY_API_HOSTS) {
    if (signal?.aborted) {
      throw new DOMException('Request aborted', 'AbortError');
    }

    try {
      const response = await fetchFn(
        `${host}${pathAndQuery}`,
        signal ? { method: 'GET', signal } : { method: 'GET' }
      );
      if (
        response.ok ||
        (response.status >= 400 && response.status < 500 && response.status !== 429)
      ) {
        return response;
      }
      lastResponse = response;
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
        throw error;
      }
      lastError = error;
    }
  }

  if (lastResponse) {
    return lastResponse;
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('Unable to reach Iconify API mirrors. Check your internet connection.');
};

interface IconifyJsonIconData {
  body?: unknown;
  width?: unknown;
  height?: unknown;
  left?: unknown;
  top?: unknown;
}

interface IconifyJsonAliasData {
  parent?: unknown;
  width?: unknown;
  height?: unknown;
  left?: unknown;
  top?: unknown;
  hFlip?: unknown;
  vFlip?: unknown;
  rotate?: unknown;
}

interface IconifyJsonPayload {
  width?: unknown;
  height?: unknown;
  left?: unknown;
  top?: unknown;
  icons?: Record<string, IconifyJsonIconData>;
  aliases?: Record<string, IconifyJsonAliasData>;
}

const buildSvgFromIconifyJson = (
  payload: IconifyJsonPayload,
  iconName: string
): string | undefined => {
  const iconsMap = payload.icons;
  if (!iconsMap || typeof iconsMap !== 'object') {
    return undefined;
  }

  let data = iconsMap[iconName];
  let aliasMeta: IconifyJsonAliasData | undefined;

  if (!data && payload.aliases && typeof payload.aliases === 'object') {
    const alias = payload.aliases[iconName];
    if (alias && typeof alias.parent === 'string') {
      aliasMeta = alias;
      data = iconsMap[alias.parent];
    }
  }

  if (!data || typeof data.body !== 'string' || data.body.trim().length === 0) {
    return undefined;
  }

  const left =
    typeof aliasMeta?.left === 'number'
      ? aliasMeta.left
      : typeof data.left === 'number'
        ? data.left
        : typeof payload.left === 'number'
          ? payload.left
          : 0;
  const top =
    typeof aliasMeta?.top === 'number'
      ? aliasMeta.top
      : typeof data.top === 'number'
        ? data.top
        : typeof payload.top === 'number'
          ? payload.top
          : 0;
  const width =
    typeof aliasMeta?.width === 'number'
      ? aliasMeta.width
      : typeof data.width === 'number'
        ? data.width
        : typeof payload.width === 'number'
          ? payload.width
          : 24;
  const height =
    typeof aliasMeta?.height === 'number'
      ? aliasMeta.height
      : typeof data.height === 'number'
        ? data.height
        : typeof payload.height === 'number'
          ? payload.height
          : 24;

  const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" width="${width}" height="${height}">${data.body}</svg>`;
  const cleanSvg = sanitizeSvgMarkup(rawSvg);
  return cleanSvg && /<svg[\s>]/i.test(cleanSvg) ? cleanSvg : undefined;
};

/**
 * Fetches sanitized SVG markup for a batch of icon names belonging to one Iconify prefix
 * in a single JSON request (`/<prefix>.json?icons=...`), avoiding per-icon request bursts.
 */
const fetchIconifyPrefixBatch = async (
  prefix: OpenIconifyPrefix,
  names: readonly string[],
  fetchFn: typeof fetch,
  signal?: AbortSignal
): Promise<Map<string, string>> => {
  const svgs = new Map<string, string>();
  if (names.length === 0) {
    return svgs;
  }

  const iconsParam = names.map((name) => encodeURIComponent(name)).join(',');
  const response = await fetchIconifyWithFallback(
    `/${encodeURIComponent(prefix)}.json?icons=${iconsParam}`,
    fetchFn,
    signal
  );

  if (!response.ok) {
    return svgs;
  }

  const payload = (await response.json()) as IconifyJsonPayload;
  for (const name of names) {
    const svg = buildSvgFromIconifyJson(payload, name);
    if (svg) {
      svgs.set(name, svg);
    }
  }
  return svgs;
};

const mapWithConcurrency = async <T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const worker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      const item = items[current];
      if (item !== undefined) {
        results[current] = await mapper(item);
      }
    }
  };

  const workerCount = Math.min(limit, Math.max(1, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
};

interface GitHubTreeEntry {
  path?: unknown;
  type?: unknown;
}

const collectGitHubSvgsViaTree = async (
  fetchFn: typeof fetch
): Promise<CollectedGitHubSvg[] | null> => {
  for (const endpoint of GITHUB_CNI_TREE_ENDPOINTS) {
    try {
      const response = await fetchFn(endpoint.treeUrl, { method: 'GET' });
      if (!response.ok) {
        continue;
      }
      const payload = (await response.json()) as { tree?: unknown };
      if (!Array.isArray(payload.tree)) {
        continue;
      }

      const collected: CollectedGitHubSvg[] = [];
      for (const rawEntry of payload.tree) {
        if (collected.length >= MAX_LOCAL_GITHUB_ICONS) {
          break;
        }
        if (typeof rawEntry !== 'object' || rawEntry === null) {
          continue;
        }
        const entry = rawEntry as GitHubTreeEntry;
        const entryType = typeof entry.type === 'string' ? entry.type : '';
        const entryPath = typeof entry.path === 'string' ? entry.path : '';
        if (entryType !== 'blob' || !/^svg\/.+\.svg$/i.test(entryPath)) {
          continue;
        }

        const segments = entryPath.split('/');
        const fileName = segments[segments.length - 1] ?? '';
        if (!fileName) {
          continue;
        }
        const category =
          segments.length > 2 ? toSafeSlug(segments[1] ?? 'cloud-native') : 'cloud-native';
        const encodedPath = segments.map((part) => encodeURIComponent(part)).join('/');
        collected.push({
          name: fileName,
          category,
          downloadUrl: `${endpoint.rawBase}/${encodedPath}`
        });
      }

      if (collected.length > 0) {
        return collected;
      }
    } catch {
      // Fall back to next branch or directory listing endpoint.
    }
  }
  return null;
};

interface GitHubContentItem {
  name?: unknown;
  path?: unknown;
  type?: unknown;
  url?: unknown;
  download_url?: unknown;
}

interface CollectedGitHubSvg {
  name: string;
  category: string;
  downloadUrl: string;
}

const collectGitHubSvgs = async (
  directoryUrl: string,
  fetchFn: typeof fetch,
  category: string,
  depth: number,
  results: CollectedGitHubSvg[]
): Promise<void> => {
  if (results.length >= MAX_LOCAL_GITHUB_ICONS) {
    return;
  }

  const response = await fetchFn(directoryUrl, { method: 'GET' });
  if (!response.ok) {
    const message = await extractErrorMessage(response, 'Failed to list GitHub icon directory');
    throw new Error(message);
  }

  const items = (await response.json()) as unknown;
  if (!Array.isArray(items)) {
    throw new Error('Unexpected GitHub directory listing payload.');
  }

  const subdirs: Array<{ url: string; name: string }> = [];

  for (const rawItem of items) {
    if (results.length >= MAX_LOCAL_GITHUB_ICONS) {
      break;
    }
    if (typeof rawItem !== 'object' || rawItem === null) {
      continue;
    }
    const item = rawItem as GitHubContentItem;
    const type = typeof item.type === 'string' ? item.type : '';
    const name = typeof item.name === 'string' ? item.name : '';

    if (type === 'file' && name.toLowerCase().endsWith('.svg')) {
      if (typeof item.download_url === 'string' && item.download_url.length > 0) {
        results.push({ name, category, downloadUrl: item.download_url });
      }
    } else if (type === 'dir' && depth < 1 && typeof item.url === 'string' && item.url.length > 0) {
      subdirs.push({ url: item.url, name });
    }
  }

  for (const subdir of subdirs) {
    if (results.length >= MAX_LOCAL_GITHUB_ICONS) {
      break;
    }
    await collectGitHubSvgs(subdir.url, fetchFn, toSafeSlug(subdir.name), depth + 1, results);
  }
};

const fetchGitHubReadme = async (fetchFn: typeof fetch): Promise<string | undefined> => {
  for (const readmeUrl of GITHUB_CNI_README_URLS) {
    try {
      const response = await fetchFn(readmeUrl, { method: 'GET' });
      if (!response.ok) {
        continue;
      }
      const rawText = await response.text();
      if (!rawText.trim()) {
        continue;
      }

      try {
        const parsed = JSON.parse(rawText) as {
          content?: unknown;
          encoding?: unknown;
          download_url?: unknown;
        };
        if (
          typeof parsed.content === 'string' &&
          (parsed.encoding === 'base64' || parsed.encoding === undefined)
        ) {
          return decodeBase64Utf8(parsed.content);
        }
        if (typeof parsed.download_url === 'string' && parsed.download_url.length > 0) {
          const rawRes = await fetchFn(parsed.download_url, { method: 'GET' });
          if (rawRes.ok) {
            return await rawRes.text();
          }
        }
      } catch {
        return rawText;
      }
    } catch {
      // Try next README source.
    }
  }
  return undefined;
};

const installCloudNativeIsometricLocal = async (
  meta: CuratedPackDefinition,
  fetchFn: typeof fetch
): Promise<RegisteredIconPack> => {
  // Prefer GitHub's single-request Git Trees API to avoid unauthenticated per-directory rate limits.
  const collected: CollectedGitHubSvg[] = (await collectGitHubSvgsViaTree(fetchFn)) ?? [];
  if (collected.length === 0) {
    await collectGitHubSvgs(GITHUB_CNI_SVG_API, fetchFn, 'cloud-native', 0, collected);
  }

  if (collected.length === 0) {
    throw new Error('No SVG icons were found in the Cloud Native Isometric repository.');
  }

  const [readme, downloadedIcons] = await Promise.all([
    fetchGitHubReadme(fetchFn),
    mapWithConcurrency(
      collected,
      LOCAL_FETCH_CONCURRENCY,
      async (entry): Promise<IconCatalogEntry | null> => {
        try {
          const res = await fetchFn(entry.downloadUrl, { method: 'GET' });
          if (!res.ok) {
            return null;
          }
          const rawSvg = await res.text();
          // Honor CC BY-ND 4.0: never alter or re-serialize upstream SVG bytes.
          if (!isSafeUnmodifiedSvg(rawSvg)) {
            return null;
          }
          const slug = toSafeSlug(entry.name);
          const label = formatIconLabel(entry.name);
          return {
            id: `${meta.id}:${slug}`,
            name: label,
            packId: meta.id,
            category: entry.category,
            keywords: [meta.id, entry.category, slug, label.toLowerCase()],
            accentColor: meta.accentColor,
            url: encodeSvgDataUrl(rawSvg),
            isIsometric: true
          };
        } catch {
          return null;
        }
      }
    )
  ]);

  const icons: IconCatalogEntry[] = [];
  const seenIds = new Set<string>();
  for (const icon of downloadedIcons) {
    if (icon && !seenIds.has(icon.id)) {
      seenIds.add(icon.id);
      icons.push(icon);
    }
  }

  if (icons.length === 0) {
    throw new Error('Failed to download valid SVG icons for Cloud Native Isometric.');
  }

  return {
    id: meta.id,
    name: meta.name,
    license: meta.license,
    licenseUrl: meta.licenseUrl,
    attribution: meta.attribution,
    sourceUrl: meta.sourceUrl,
    noDerivatives: true,
    description: meta.description,
    ...(readme ? { readme } : {}),
    icons
  };
};

const installIconifyCuratedPackLocal = async (
  meta: CuratedPackDefinition,
  prefix: OpenIconifyPrefix,
  seeds: readonly CuratedIconSeed[],
  fetchFn: typeof fetch
): Promise<RegisteredIconPack> => {
  let batchSvgs = new Map<string, string>();
  try {
    batchSvgs = await fetchIconifyPrefixBatch(
      prefix,
      seeds.map((seed) => seed.slug),
      fetchFn
    );
  } catch {
    batchSvgs = new Map<string, string>();
  }

  const downloaded = await mapWithConcurrency(
    seeds,
    LOCAL_FETCH_CONCURRENCY,
    async (seed): Promise<IconCatalogEntry | null> => {
      let cleanSvg = batchSvgs.get(seed.slug);
      if (!cleanSvg) {
        try {
          const response = await fetchIconifyWithFallback(
            `/${encodeURIComponent(prefix)}/${encodeURIComponent(seed.slug)}.svg`,
            fetchFn
          );
          if (!response.ok) {
            return null;
          }
          const rawSvg = await response.text();
          const sanitized = sanitizeSvgMarkup(rawSvg);
          if (!sanitized || !/<svg[\s>]/i.test(sanitized)) {
            return null;
          }
          cleanSvg = sanitized;
        } catch {
          return null;
        }
      }

      return {
        id: `${meta.id}:${seed.slug}`,
        name: seed.name,
        packId: meta.id,
        category: seed.category,
        keywords: [meta.id, prefix, seed.category, seed.slug, ...seed.keywords],
        accentColor: meta.accentColor,
        url: encodeSvgDataUrl(cleanSvg),
        isIsometric: false
      };
    }
  );

  const icons: IconCatalogEntry[] = downloaded.filter(
    (entry): entry is IconCatalogEntry => entry !== null
  );

  if (icons.length === 0) {
    throw new Error(`Failed to download icons for "${meta.name}" from Iconify.`);
  }

  return {
    id: meta.id,
    name: meta.name,
    license: meta.license,
    licenseUrl: meta.licenseUrl,
    attribution: meta.attribution,
    sourceUrl: meta.sourceUrl,
    noDerivatives: false,
    description: meta.description,
    icons
  };
};

interface RawServerIcon {
  id?: unknown;
  name?: unknown;
  packId?: unknown;
  category?: unknown;
  keywords?: unknown;
  accentColor?: unknown;
  glyph?: unknown;
  url?: unknown;
  svg?: unknown;
  isIsometric?: unknown;
}

interface RawServerPack {
  id?: unknown;
  name?: unknown;
  license?: unknown;
  licenseUrl?: unknown;
  attribution?: unknown;
  sourceUrl?: unknown;
  noDerivatives?: unknown;
  readme?: unknown;
  description?: unknown;
  installed?: unknown;
  icons?: unknown;
  pack?: unknown;
}

const normalizeServerIcon = (
  raw: RawServerIcon,
  packId: string,
  defaultAccentColor: string,
  noDerivatives: boolean
): IconCatalogEntry | null => {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!id || !name) {
    return null;
  }

  let safeUrl: string | undefined;
  if (typeof raw.url === 'string' && raw.url.trim().length > 0) {
    if (noDerivatives && raw.url.trim().toLowerCase().startsWith('data:image/svg+xml')) {
      safeUrl = raw.url;
    } else {
      safeUrl = sanitizeSvgDataUrl(raw.url) || undefined;
    }
  } else if (typeof raw.svg === 'string' && raw.svg.trim().length > 0) {
    if (noDerivatives) {
      if (isSafeUnmodifiedSvg(raw.svg)) {
        safeUrl = encodeSvgDataUrl(raw.svg);
      }
    } else {
      const cleanSvg = sanitizeSvgMarkup(raw.svg);
      if (cleanSvg && /<svg[\s>]/i.test(cleanSvg)) {
        safeUrl = encodeSvgDataUrl(cleanSvg);
      }
    }
  }

  const category =
    typeof raw.category === 'string' && raw.category.trim().length > 0 ? raw.category : packId;
  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.filter((kw): kw is string => typeof kw === 'string')
    : [packId, category, name.toLowerCase()];
  const accentColor =
    typeof raw.accentColor === 'string' && raw.accentColor.trim().length > 0
      ? raw.accentColor
      : defaultAccentColor;

  return {
    id,
    name,
    packId: typeof raw.packId === 'string' && raw.packId.trim().length > 0 ? raw.packId : packId,
    category,
    keywords,
    accentColor,
    ...(typeof raw.glyph === 'string' ? { glyph: raw.glyph } : {}),
    ...(safeUrl ? { url: safeUrl } : {}),
    isIsometric: typeof raw.isIsometric === 'boolean' ? raw.isIsometric : true
  };
};

const normalizeServerPack = (
  rawPayload: unknown,
  fallbackId?: string
): RegisteredIconPack | null => {
  if (typeof rawPayload !== 'object' || rawPayload === null) {
    return null;
  }

  const envelope = rawPayload as RawServerPack;
  const candidate =
    typeof envelope.pack === 'object' && envelope.pack !== null
      ? (envelope.pack as RawServerPack)
      : envelope;

  const id = typeof candidate.id === 'string' ? candidate.id.trim() : (fallbackId ?? '');
  if (!id || !Array.isArray(candidate.icons)) {
    return null;
  }

  const curatedMeta = CURATED_PACK_MAP.get(id);
  const noDerivatives =
    typeof candidate.noDerivatives === 'boolean'
      ? candidate.noDerivatives
      : (curatedMeta?.noDerivatives ?? false);
  const accentColor = curatedMeta?.accentColor ?? '#38bdf8';

  const icons: IconCatalogEntry[] = [];
  for (const rawIcon of candidate.icons) {
    if (typeof rawIcon === 'object' && rawIcon !== null) {
      const normalized = normalizeServerIcon(
        rawIcon as RawServerIcon,
        id,
        accentColor,
        noDerivatives
      );
      if (normalized) {
        icons.push(normalized);
      }
    }
  }

  const name =
    typeof candidate.name === 'string' && candidate.name.trim().length > 0
      ? candidate.name
      : (curatedMeta?.name ?? id);
  const license =
    typeof candidate.license === 'string' && candidate.license.trim().length > 0
      ? candidate.license
      : (curatedMeta?.license ?? 'MIT');
  const licenseUrl =
    typeof candidate.licenseUrl === 'string' ? candidate.licenseUrl : curatedMeta?.licenseUrl;
  const attribution =
    typeof candidate.attribution === 'string' ? candidate.attribution : curatedMeta?.attribution;
  const sourceUrl =
    typeof candidate.sourceUrl === 'string' ? candidate.sourceUrl : curatedMeta?.sourceUrl;
  const description =
    typeof candidate.description === 'string' ? candidate.description : curatedMeta?.description;
  const readme = typeof candidate.readme === 'string' ? candidate.readme : undefined;

  return {
    id,
    name,
    license,
    ...(licenseUrl ? { licenseUrl } : {}),
    ...(attribution ? { attribution } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    noDerivatives,
    ...(description ? { description } : {}),
    ...(readme ? { readme } : {}),
    icons
  };
};

const fetchServerPackById = async (
  packId: string,
  fetchFn: typeof fetch,
  baseUrl?: string
): Promise<RegisteredIconPack> => {
  const url = `${normalizeBaseUrl(baseUrl)}/api/packs/${encodeURIComponent(packId)}`;
  const response = await fetchFn(url, {
    method: 'GET',
    headers: buildServerHeaders(false)
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, `Failed to load pack "${packId}"`);
    throw new Error(message);
  }

  const json: unknown = await response.json();
  const normalized = normalizeServerPack(json, packId);
  if (!normalized) {
    throw new Error(`Invalid pack payload returned for "${packId}".`);
  }
  return normalized;
};

/**
 * Looks up a curated pack definition by ID.
 *
 * @param packId - Curated pack identifier.
 * @returns Matching `CuratedPackDefinition`, or `undefined` if not found.
 */
export const getCuratedPackDefinition = (packId: string): CuratedPackDefinition | undefined => {
  return CURATED_PACK_MAP.get(packId);
};

/**
 * Installs an optional icon pack in either server mode (`POST /api/packs/:id/install`)
 * or local browser mode (GitHub / Iconify + `localStorage` persistence) and registers
 * it into the active `iconPacks` catalog.
 *
 * @param packId - Identifier of the curated pack to install.
 * @param options - Server availability and optional `fetchFn` / `baseUrl` overrides.
 * @returns The newly registered `RegisteredIconPack`.
 * @throws {Error} When the pack ID is unknown or installation fails.
 */
export const installPack = async (
  packId: string,
  options: PackServiceOptions
): Promise<RegisteredIconPack> => {
  const fetchFn = resolveFetch(options.fetchFn);

  if (options.serverAvailable) {
    const installUrl = `${normalizeBaseUrl(options.baseUrl)}/api/packs/${encodeURIComponent(packId)}/install`;
    const response = await fetchFn(installUrl, {
      method: 'POST',
      headers: buildServerHeaders(false)
    });

    if (!response.ok) {
      const message = await extractErrorMessage(response, `Failed to install pack "${packId}"`);
      throw new Error(message);
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    const pack =
      normalizeServerPack(payload, packId) ??
      (await fetchServerPackById(packId, fetchFn, options.baseUrl));
    registerIconPack(pack);
    return pack;
  }

  const meta = CURATED_PACK_MAP.get(packId);
  if (!meta) {
    throw new Error(`Unknown icon pack "${packId}".`);
  }

  let installedPack: RegisteredIconPack;
  if (packId === 'cloud-native-isometric') {
    installedPack = await installCloudNativeIsometricLocal(meta, fetchFn);
  } else if (packId === 'simple-icons-infra') {
    installedPack = await installIconifyCuratedPackLocal(
      meta,
      'simple-icons',
      SIMPLE_ICONS_INFRA_SEEDS,
      fetchFn
    );
  } else if (packId === 'open-tech-logos') {
    installedPack = await installIconifyCuratedPackLocal(
      meta,
      'logos',
      OPEN_TECH_LOGOS_SEEDS,
      fetchFn
    );
  } else {
    throw new Error(`No local installer configured for pack "${packId}".`);
  }

  await putStoredPack(installedPack);
  registerIconPack(installedPack);
  return installedPack;
};

/**
 * Uninstalls an optional icon pack from the server (`DELETE /api/packs/:id`) or
 * local browser storage and removes it from the active `iconPacks` catalog.
 *
 * @param packId - Identifier of the pack to remove.
 * @param options - Server availability and optional `fetchFn` / `baseUrl` overrides.
 */
export const uninstallPack = async (packId: string, options: PackServiceOptions): Promise<void> => {
  const fetchFn = resolveFetch(options.fetchFn);

  if (options.serverAvailable) {
    const deleteUrl = `${normalizeBaseUrl(options.baseUrl)}/api/packs/${encodeURIComponent(packId)}`;
    const response = await fetchFn(deleteUrl, {
      method: 'DELETE',
      headers: buildServerHeaders(false)
    });

    if (!response.ok && response.status !== 404) {
      const message = await extractErrorMessage(response, `Failed to remove pack "${packId}"`);
      throw new Error(message);
    }
  } else {
    await deleteStoredPack(packId);
  }

  unregisterIconPack(packId);
};

/**
 * Hydrates previously installed optional icon packs into `iconPacks.ts` from either
 * `@draftcube/server` (`GET /api/packs` + `GET /api/packs/:id`) or IndexedDB local storage.
 *
 * @param options - Server availability and optional `fetchFn` / `baseUrl` overrides.
 * @returns Array of hydrated optional `RegisteredIconPack` instances.
 */
export const hydrateInstalledPacks = async (
  options: PackServiceOptions
): Promise<RegisteredIconPack[]> => {
  const fetchFn = resolveFetch(options.fetchFn);

  if (!options.serverAvailable) {
    const stored = await readStoredPacks();
    const hydrated: RegisteredIconPack[] = [];
    for (const pack of Object.values(stored)) {
      registerIconPack(pack);
      hydrated.push(pack);
    }
    return hydrated;
  }

  const listUrl = `${normalizeBaseUrl(options.baseUrl)}/api/packs`;
  const response = await fetchFn(listUrl, {
    method: 'GET',
    headers: buildServerHeaders(false)
  });

  if (!response.ok) {
    const message = await extractErrorMessage(response, 'Failed to fetch installed packs');
    throw new Error(message);
  }

  const raw: unknown = await response.json();
  const entries: unknown[] = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { packs?: unknown }).packs)
      ? ((raw as { packs: unknown[] }).packs ?? [])
      : [];

  const hydrated: RegisteredIconPack[] = [];

  for (const entry of entries) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const candidate = entry as RawServerPack;
    if (candidate.installed === false) {
      continue;
    }
    const id = typeof candidate.id === 'string' ? candidate.id.trim() : '';
    if (!id || id === 'core') {
      continue;
    }

    const pack =
      normalizeServerPack(candidate, id) ??
      (await fetchServerPackById(id, fetchFn, options.baseUrl));
    registerIconPack(pack);
    hydrated.push(pack);
  }

  return hydrated;
};

/**
 * Searches Iconify's public catalog restricted strictly to allowlisted permissive-license
 * collections (`OPEN_ICONIFY_SETS`). Any non-allowlisted prefixes returned upstream are
 * discarded as defense-in-depth. Icon previews are batch-fetched via Iconify's JSON endpoint
 * (at most one request per prefix) with mirror fallback to avoid per-image rate-limit bursts.
 *
 * @param query - Free-text search query (e.g. `'postgres'`, `'kafka'`).
 * @param prefixFilter - Optional single allowlisted prefix or `'all'`.
 * @param fetchFn - Optional custom `fetch` implementation for testing.
 * @param signal - Optional `AbortSignal` to cancel stale in-flight searches.
 * @returns Array of verified permissive-license `IconifySearchResult` entries.
 */
export const searchOpenIconifyIcons = async (
  query: string,
  prefixFilter: OpenIconifyPrefix | 'all' = 'all',
  fetchFn?: typeof fetch,
  signal?: AbortSignal
): Promise<IconifySearchResult[]> => {
  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  if (prefixFilter !== 'all' && !Object.hasOwn(OPEN_ICONIFY_SETS, prefixFilter)) {
    return [];
  }

  const prefixes = prefixFilter === 'all' ? Object.keys(OPEN_ICONIFY_SETS).join(',') : prefixFilter;
  const searchPath = `/search?query=${encodeURIComponent(trimmed)}&limit=${ICONIFY_SEARCH_LIMIT}&prefixes=${encodeURIComponent(prefixes)}`;

  const resolvedFetch = resolveFetch(fetchFn);
  const response = await fetchIconifyWithFallback(searchPath, resolvedFetch, signal);
  if (!response.ok) {
    const message = await extractErrorMessage(response, 'Iconify search failed');
    throw new Error(message);
  }

  const payload = (await response.json()) as { icons?: unknown };
  if (!Array.isArray(payload.icons)) {
    return [];
  }

  const results: IconifySearchResult[] = [];
  const seen = new Set<string>();
  const namesByPrefix = new Map<OpenIconifyPrefix, string[]>();

  for (const rawId of payload.icons) {
    if (typeof rawId !== 'string') {
      continue;
    }
    const colonIdx = rawId.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const prefix = rawId.slice(0, colonIdx);
    const name = rawId.slice(colonIdx + 1);

    if (!name || !Object.hasOwn(OPEN_ICONIFY_SETS, prefix)) {
      continue;
    }

    const safePrefix = prefix as OpenIconifyPrefix;
    if (prefixFilter !== 'all' && safePrefix !== prefixFilter) {
      continue;
    }

    const fullId = `${safePrefix}:${name}`;
    if (seen.has(fullId)) {
      continue;
    }
    seen.add(fullId);

    const bucket = namesByPrefix.get(safePrefix) ?? [];
    bucket.push(name);
    namesByPrefix.set(safePrefix, bucket);

    const setMeta = OPEN_ICONIFY_SETS[safePrefix];
    results.push({
      fullId,
      prefix: safePrefix,
      name,
      setName: setMeta.name,
      license: setMeta.license,
      licenseUrl: setMeta.licenseUrl,
      previewUrl: `${ICONIFY_API_BASE}/${encodeURIComponent(safePrefix)}/${encodeURIComponent(name)}.svg`
    });
  }

  // Hydrate all matching icons in 1 batched JSON request per prefix instead of 36 separate <img> fetches.
  const batchEntries = Array.from(namesByPrefix.entries());
  const batchResults = await Promise.all(
    batchEntries.map(async ([prefix, names]) => {
      try {
        const svgs = await fetchIconifyPrefixBatch(prefix, names, resolvedFetch, signal);
        return [prefix, svgs] as const;
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) {
          throw error;
        }
        return [prefix, new Map<string, string>()] as const;
      }
    })
  );

  const svgLookup = new Map<OpenIconifyPrefix, Map<string, string>>(batchResults);

  return results.map((entry) => {
    const cleanSvg = svgLookup.get(entry.prefix)?.get(entry.name);
    if (!cleanSvg) {
      return entry;
    }
    return {
      ...entry,
      svgMarkup: cleanSvg,
      previewUrl: encodeSvgDataUrl(cleanSvg)
    };
  });
};

/**
 * Fetches an allowlisted Iconify icon SVG (reusing pre-fetched sanitized batch SVG when present),
 * sanitizes it with DOMPurify via `sanitizeSvgMarkup`, and returns a flat 2D `CustomIcon`
 * (`isIsometric: false`) ready for `DiagramDocument.customIcons`.
 *
 * @param result - Search result from `searchOpenIconifyIcons`.
 * @param fetchFn - Optional custom `fetch` implementation for testing.
 * @returns Sanitized `CustomIcon` entry (`id: 'iconify:<prefix>:<name>'`).
 * @throws {Error} When the prefix is not allowlisted, fetch fails, or SVG markup is invalid.
 */
export const fetchIconifyIconAsCustomIcon = async (
  result: IconifySearchResult,
  fetchFn?: typeof fetch
): Promise<CustomIcon> => {
  if (!Object.hasOwn(OPEN_ICONIFY_SETS, result.prefix)) {
    throw new Error(`Iconify collection "${result.prefix}" is not on the permissive allowlist.`);
  }

  let cleanSvg = result.svgMarkup ? sanitizeSvgMarkup(result.svgMarkup) : '';
  if (!cleanSvg || !/<svg[\s>]/i.test(cleanSvg)) {
    const svgPath = `/${encodeURIComponent(result.prefix)}/${encodeURIComponent(result.name)}.svg`;
    const resolvedFetch = resolveFetch(fetchFn);
    const response = await fetchIconifyWithFallback(svgPath, resolvedFetch);

    if (!response.ok) {
      const message = await extractErrorMessage(
        response,
        `Failed to fetch Iconify icon "${result.fullId}"`
      );
      throw new Error(message);
    }

    const rawSvg = await response.text();
    cleanSvg = sanitizeSvgMarkup(rawSvg);
    if (!cleanSvg || !/<svg[\s>]/i.test(cleanSvg)) {
      throw new Error(`Iconify icon "${result.fullId}" returned invalid SVG markup.`);
    }
  }

  return {
    id: `iconify:${result.prefix}:${result.name}`,
    name: formatIconLabel(result.name),
    url: encodeSvgDataUrl(cleanSvg),
    collection: result.prefix,
    isIsometric: false
  };
};
