import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { safeIdSchema } from '@draftcube/core';
import { z } from 'zod';
import { InvalidIdError } from '../storage/fsStorage.js';

const GITHUB_API_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'draftcube-server'
};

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

const GITHUB_CONTENTS_URL =
  'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg';
const GITHUB_README_MASTER_URL =
  'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/master/README.md';
const GITHUB_README_MAIN_URL =
  'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/README.md';
const GITHUB_RAW_SVG_BASE_URL =
  'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg';
const MAX_CLOUD_NATIVE_ICONS = 150;

// Official Iconify API mirrors used in order on transient network, 429, or 5xx failures.
const ICONIFY_API_HOSTS = [
  'https://api.iconify.design',
  'https://api.simplesvg.com',
  'https://api.unisvg.com'
] as const;
const FETCH_CONCURRENCY = 6;

/** Zod schema validating an individual icon entry inside an installed icon pack. */
export const PackIconSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  keywords: z.array(z.string()),
  url: z.string().min(1),
  isIsometric: z.boolean()
});

/** Typed icon entry stored inside an icon pack. */
export type PackIcon = z.infer<typeof PackIconSchema>;

/** Zod schema validating a persisted icon pack manifest on disk and over HTTP. */
export const InstalledIconPackSchema = z.object({
  id: safeIdSchema,
  name: z.string().min(1),
  description: z.string().min(1),
  license: z.string().min(1),
  licenseUrl: z.string().url(),
  attribution: z.string().min(1),
  sourceUrl: z.string().url(),
  noDerivatives: z.boolean(),
  installedAt: z.string().min(1),
  readme: z.string().optional(),
  icons: z.array(PackIconSchema)
});

/** Persisted icon pack manifest with full icon entries and license metadata. */
export type InstalledIconPack = z.infer<typeof InstalledIconPackSchema>;

/** Summary metadata returned by `GET /api/packs` and `PackManager.listPacks()`. */
export interface PackSummary {
  id: string;
  name: string;
  description: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  sourceUrl: string;
  noDerivatives: boolean;
  curated: boolean;
  installed: boolean;
  iconCount: number;
  installedAt?: string;
}

/** Curated icon pack definition including license metadata and fetch strategy. */
export interface CuratedPackDefinition {
  id: string;
  name: string;
  description: string;
  license: string;
  licenseUrl: string;
  attribution: string;
  sourceUrl: string;
  noDerivatives: boolean;
  fetchPack: (fetchFn: typeof fetch) => Promise<{ icons: PackIcon[]; readme?: string }>;
}

/** Persistence and installation interface for optional server-side icon packs. */
export interface PackManager {
  /** Lists all curated packs merged with any extra custom packs installed on disk. */
  listPacks(): Promise<PackSummary[]>;
  /** Loads an installed icon pack by ID, or `null` if not installed. */
  getInstalledPack(id: string): Promise<InstalledIconPack | null>;
  /** Downloads, validates, and atomically installs a curated pack by ID. */
  installCuratedPack(id: string): Promise<InstalledIconPack>;
  /** Validates and atomically persists a custom icon pack manifest. */
  saveCustomPack(pack: InstalledIconPack): Promise<InstalledIconPack>;
  /** Removes an installed pack from disk. Returns `true` if removed, `false` if missing. */
  removePack(id: string): Promise<boolean>;
}

/** Error thrown when attempting to install a curated pack ID that does not exist. */
export class UnknownCuratedPackError extends Error {
  readonly id: string;

  constructor(id: string) {
    super(`Unknown curated icon pack "${id}".`);
    this.name = 'UnknownCuratedPackError';
    this.id = id;
  }
}

/** Error thrown when fetching or validating upstream pack assets fails. */
export class PackFetchError extends Error {
  readonly packId: string;

  constructor(packId: string, message: string) {
    super(message);
    this.name = 'PackFetchError';
    this.packId = packId;
  }
}

/** Options accepted by `FileSystemPackManager`. */
export interface FileSystemPackManagerOptions {
  /** Base data directory containing the `packs/` subdirectory. */
  dataDir: string;
  /** Optional `fetch` implementation injected for deterministic offline tests. */
  fetchFn?: typeof fetch;
}

interface IconifyCuratedEntry {
  slug: string;
  name: string;
  category: string;
  keywords: string[];
}

const SIMPLE_ICONS_INFRA_ENTRIES: readonly IconifyCuratedEntry[] = [
  {
    slug: 'postgresql',
    name: 'PostgreSQL',
    category: 'database',
    keywords: ['sql', 'postgres', 'db']
  },
  { slug: 'redis', name: 'Redis', category: 'database', keywords: ['cache', 'kv', 'memory'] },
  {
    slug: 'apachekafka',
    name: 'Apache Kafka',
    category: 'messaging',
    keywords: ['kafka', 'queue', 'stream']
  },
  {
    slug: 'docker',
    name: 'Docker',
    category: 'container',
    keywords: ['container', 'oci', 'image']
  },
  {
    slug: 'kubernetes',
    name: 'Kubernetes',
    category: 'container',
    keywords: ['k8s', 'orchestration', 'cluster']
  },
  { slug: 'nginx', name: 'NGINX', category: 'network', keywords: ['proxy', 'ingress', 'web'] },
  {
    slug: 'traefikproxy',
    name: 'Traefik Proxy',
    category: 'network',
    keywords: ['proxy', 'ingress', 'router']
  },
  { slug: 'caddy', name: 'Caddy', category: 'network', keywords: ['proxy', 'tls', 'web'] },
  {
    slug: 'prometheus',
    name: 'Prometheus',
    category: 'observability',
    keywords: ['metrics', 'monitoring', 'tsdb']
  },
  {
    slug: 'grafana',
    name: 'Grafana',
    category: 'observability',
    keywords: ['dashboards', 'metrics', 'logs']
  },
  {
    slug: 'rabbitmq',
    name: 'RabbitMQ',
    category: 'messaging',
    keywords: ['amqp', 'queue', 'broker']
  },
  { slug: 'mongodb', name: 'MongoDB', category: 'database', keywords: ['nosql', 'document', 'db'] },
  {
    slug: 'elasticsearch',
    name: 'Elasticsearch',
    category: 'database',
    keywords: ['search', 'logs', 'index']
  },
  { slug: 'terraform', name: 'Terraform', category: 'iac', keywords: ['iac', 'provision', 'hcl'] },
  { slug: 'linux', name: 'Linux', category: 'compute', keywords: ['os', 'kernel', 'host'] },
  { slug: 'rust', name: 'Rust', category: 'runtime', keywords: ['lang', 'cargo', 'systems'] },
  { slug: 'python', name: 'Python', category: 'runtime', keywords: ['lang', 'pip', 'ml'] },
  { slug: 'go', name: 'Go', category: 'runtime', keywords: ['golang', 'service', 'api'] },
  {
    slug: 'nodedotjs',
    name: 'Node.js',
    category: 'runtime',
    keywords: ['node', 'javascript', 'js']
  },
  {
    slug: 'cloudflare',
    name: 'Cloudflare',
    category: 'cloud',
    keywords: ['cdn', 'dns', 'waf', 'edge']
  },
  { slug: 'github', name: 'GitHub', category: 'vcs', keywords: ['git', 'repo', 'ci'] },
  { slug: 'gitlab', name: 'GitLab', category: 'vcs', keywords: ['git', 'repo', 'ci'] },
  { slug: 'amazonaws', name: 'AWS', category: 'cloud', keywords: ['amazon', 'cloud', 'aws'] },
  {
    slug: 'googlecloud',
    name: 'Google Cloud',
    category: 'cloud',
    keywords: ['gcp', 'cloud', 'google']
  }
];

const OPEN_TECH_LOGO_ENTRIES: readonly IconifyCuratedEntry[] = [
  { slug: 'aws', name: 'AWS', category: 'cloud', keywords: ['amazon', 'cloud', 'aws'] },
  {
    slug: 'google-cloud',
    name: 'Google Cloud',
    category: 'cloud',
    keywords: ['gcp', 'cloud', 'google']
  },
  {
    slug: 'microsoft-azure',
    name: 'Microsoft Azure',
    category: 'cloud',
    keywords: ['azure', 'cloud', 'microsoft']
  },
  {
    slug: 'kubernetes',
    name: 'Kubernetes',
    category: 'container',
    keywords: ['k8s', 'cluster', 'cncf']
  },
  { slug: 'docker-icon', name: 'Docker', category: 'container', keywords: ['container', 'docker'] },
  {
    slug: 'postgresql',
    name: 'PostgreSQL',
    category: 'database',
    keywords: ['sql', 'postgres', 'db']
  },
  { slug: 'redis', name: 'Redis', category: 'database', keywords: ['cache', 'redis'] },
  {
    slug: 'kafka-icon',
    name: 'Kafka',
    category: 'messaging',
    keywords: ['kafka', 'stream', 'queue']
  },
  { slug: 'nginx', name: 'NGINX', category: 'network', keywords: ['proxy', 'nginx', 'ingress'] },
  {
    slug: 'prometheus',
    name: 'Prometheus',
    category: 'observability',
    keywords: ['metrics', 'prometheus']
  },
  {
    slug: 'grafana',
    name: 'Grafana',
    category: 'observability',
    keywords: ['dashboards', 'grafana']
  },
  { slug: 'terraform-icon', name: 'Terraform', category: 'iac', keywords: ['iac', 'terraform'] },
  { slug: 'linux-tux', name: 'Linux', category: 'compute', keywords: ['linux', 'os', 'host'] },
  { slug: 'python', name: 'Python', category: 'runtime', keywords: ['python', 'runtime'] },
  { slug: 'rust', name: 'Rust', category: 'runtime', keywords: ['rust', 'runtime'] },
  { slug: 'nodejs-icon', name: 'Node.js', category: 'runtime', keywords: ['node', 'nodejs', 'js'] },
  { slug: 'react', name: 'React', category: 'frontend', keywords: ['react', 'ui', 'web'] },
  {
    slug: 'cloudflare-icon',
    name: 'Cloudflare',
    category: 'cloud',
    keywords: ['cloudflare', 'cdn', 'edge']
  }
];

const githubTreeResponseSchema = z.object({
  tree: z.array(
    z.object({
      path: z.unknown().optional(),
      type: z.unknown().optional()
    })
  )
});

const githubContentItemSchema = z.object({
  name: z.string().min(1),
  path: z.string().optional(),
  type: z.string().optional(),
  url: z.string().url().optional(),
  download_url: z.string().url().nullable().optional()
});

const githubContentsResponseSchema = z.array(githubContentItemSchema);

interface CollectedGitHubSvg {
  name: string;
  category: string;
  downloadUrl: string;
}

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
}

interface IconifyJsonPayload {
  width?: unknown;
  height?: unknown;
  left?: unknown;
  top?: unknown;
  icons?: Record<string, IconifyJsonIconData>;
  aliases?: Record<string, IconifyJsonAliasData>;
}

interface FetchedSvgResult {
  rawSvg: string;
  sourceUrl: string;
}

const isErrnoException = (error: unknown): error is NodeJS.ErrnoException =>
  typeof error === 'object' && error !== null && 'code' in error;

const formatIconLabel = (slug: string): string => {
  return slug
    .replace(/\.svg$/i, '')
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
};

const toSafeIconSlug = (filename: string): string => {
  return filename
    .replace(/\.svg$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
};

const assertValidSvg = (packId: string, sourceUrl: string, rawSvg: string): void => {
  if (rawSvg.trim().length === 0 || !/<svg[\s>]/i.test(rawSvg)) {
    throw new PackFetchError(packId, `Invalid or empty SVG payload received from "${sourceUrl}".`);
  }
  if (/<script[\s>]|javascript:|on[a-z]+\s*=/i.test(rawSvg)) {
    throw new PackFetchError(
      packId,
      `Rejected unsafe SVG payload containing active script content from "${sourceUrl}".`
    );
  }
};

const toSvgDataUrl = (rawSvg: string): string =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rawSvg)}`;

const fetchText = async (
  fetchFn: typeof fetch,
  packId: string,
  url: string,
  headers?: Record<string, string>
): Promise<string> => {
  let response: Response;
  try {
    response = await fetchFn(url, headers ? { headers } : undefined);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PackFetchError(packId, `Network error fetching "${url}": ${message}`);
  }

  if (!response.ok) {
    throw new PackFetchError(
      packId,
      `Upstream request to "${url}" failed with HTTP ${response.status}.`
    );
  }

  return response.text();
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

const fetchOptionalReadme = async (fetchFn: typeof fetch): Promise<string | undefined> => {
  for (const url of [GITHUB_README_MASTER_URL, GITHUB_README_MAIN_URL]) {
    try {
      const response = await fetchFn(url);
      if (response.ok) {
        const text = await response.text();
        if (text.trim().length > 0) {
          return text;
        }
      }
    } catch {
      // Try fallback branch or continue without README if unavailable.
    }
  }
  return undefined;
};

/**
 * Discovers Cloud Native Isometric SVG files using GitHub's single-request recursive
 * Git Trees API (`master`, then `main`) to avoid per-directory unauthenticated rate limits.
 *
 * @param fetchFn - Fetch implementation used for upstream requests.
 * @returns Discovered SVG entries capped at `MAX_CLOUD_NATIVE_ICONS`, or `null` if unavailable.
 */
const collectGitHubSvgsViaTree = async (
  fetchFn: typeof fetch
): Promise<CollectedGitHubSvg[] | null> => {
  for (const endpoint of GITHUB_CNI_TREE_ENDPOINTS) {
    try {
      const response = await fetchFn(endpoint.treeUrl, { headers: GITHUB_API_HEADERS });
      if (!response.ok) {
        continue;
      }

      const parsed = githubTreeResponseSchema.safeParse(await response.json());
      if (!parsed.success) {
        continue;
      }

      const collected: CollectedGitHubSvg[] = [];
      for (const entry of parsed.data.tree) {
        if (collected.length >= MAX_CLOUD_NATIVE_ICONS) {
          break;
        }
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

        // Derive category from the subdirectory segment under svg/ when present.
        const rawCategory = segments.length > 2 ? (segments[1] ?? '') : '';
        const category = (rawCategory ? toSafeIconSlug(rawCategory) : '') || 'cloud-native';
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
      // Fall back to next branch or /contents/svg directory traversal.
    }
  }

  return null;
};

/**
 * Falls back to recursive `/contents/svg` traversal (`depth <= 1`) when the Git Trees
 * endpoints fail or yield no matching SVGs.
 *
 * @param fetchFn - Fetch implementation used for upstream requests.
 * @param packId - Pack identifier for structured `PackFetchError` reporting.
 * @param directoryUrl - GitHub `/contents/...` URL to inspect.
 * @param category - Category assigned to files directly inside `directoryUrl`.
 * @param depth - Current recursion depth (`0` at `/contents/svg`, max `1`).
 * @param results - Accumulator array bounded by `MAX_CLOUD_NATIVE_ICONS`.
 */
const collectGitHubSvgsViaContents = async (
  fetchFn: typeof fetch,
  packId: string,
  directoryUrl: string,
  category: string,
  depth: number,
  results: CollectedGitHubSvg[]
): Promise<void> => {
  if (results.length >= MAX_CLOUD_NATIVE_ICONS) {
    return;
  }

  const rawListing = await fetchText(fetchFn, packId, directoryUrl, GITHUB_API_HEADERS);

  let parsedListing: z.infer<typeof githubContentsResponseSchema>;
  try {
    parsedListing = githubContentsResponseSchema.parse(JSON.parse(rawListing));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new PackFetchError(packId, `Invalid GitHub contents response: ${message}`);
  }

  const subdirs: Array<{ url: string; name: string }> = [];

  for (const entry of parsedListing) {
    if (results.length >= MAX_CLOUD_NATIVE_ICONS) {
      break;
    }

    if (
      (entry.type === undefined || entry.type === 'file') &&
      entry.name.toLowerCase().endsWith('.svg')
    ) {
      const downloadUrl =
        entry.download_url ??
        (entry.path
          ? `https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/${entry.path
              .split('/')
              .map((part) => encodeURIComponent(part))
              .join('/')}`
          : `${GITHUB_RAW_SVG_BASE_URL}/${encodeURIComponent(entry.name)}`);
      results.push({
        name: entry.name,
        category,
        downloadUrl
      });
    } else if (entry.type === 'dir' && depth < 1 && entry.url) {
      subdirs.push({ url: entry.url, name: entry.name });
    }
  }

  for (const subdir of subdirs) {
    if (results.length >= MAX_CLOUD_NATIVE_ICONS) {
      break;
    }
    const subCategory = toSafeIconSlug(subdir.name) || 'cloud-native';
    await collectGitHubSvgsViaContents(
      fetchFn,
      packId,
      subdir.url,
      subCategory,
      depth + 1,
      results
    );
  }
};

/**
 * Fetches the CC BY-ND 4.0 Cloud Native Isometric icon pack, preferring GitHub's
 * recursive Git Trees API with fallback to `/contents/svg` traversal (`depth <= 1`),
 * validating SVGs without modifying upstream bytes.
 */
const fetchCloudNativeIsometricPack = async (
  fetchFn: typeof fetch
): Promise<{ icons: PackIcon[]; readme?: string }> => {
  const packId = 'cloud-native-isometric';
  const collected: CollectedGitHubSvg[] = (await collectGitHubSvgsViaTree(fetchFn)) ?? [];

  if (collected.length === 0) {
    await collectGitHubSvgsViaContents(
      fetchFn,
      packId,
      GITHUB_CONTENTS_URL,
      'cloud-native',
      0,
      collected
    );
  }

  if (collected.length === 0) {
    throw new PackFetchError(packId, 'No SVG icons found in upstream repository.');
  }

  const [readme, downloadedIcons] = await Promise.all([
    fetchOptionalReadme(fetchFn),
    mapWithConcurrency(collected, FETCH_CONCURRENCY, async (entry) => {
      const rawSvg = await fetchText(fetchFn, packId, entry.downloadUrl);
      // CC BY-ND 4.0: validate without mutating a single byte of the fetched SVG markup.
      assertValidSvg(packId, entry.downloadUrl, rawSvg);

      const slug = toSafeIconSlug(entry.name) || 'icon';
      const keywords = Array.from(
        new Set([...slug.split('-').filter(Boolean), entry.category, 'isometric', 'cloud-native'])
      );

      return {
        id: `${packId}:${slug}`,
        name: formatIconLabel(entry.name) || slug,
        category: entry.category,
        keywords,
        url: toSvgDataUrl(rawSvg),
        isIsometric: true
      };
    })
  ]);

  const icons: PackIcon[] = [];
  const seenIds = new Set<string>();
  for (const icon of downloadedIcons) {
    if (!seenIds.has(icon.id)) {
      seenIds.add(icon.id);
      icons.push(icon);
    }
  }

  return {
    icons,
    ...(readme !== undefined ? { readme } : {})
  };
};

/**
 * Fetches an Iconify API path across official Iconify mirror hosts, retrying on
 * network errors, HTTP `429` rate limits, or `5xx` server responses.
 */
const fetchIconifyWithFallback = async (
  fetchFn: typeof fetch,
  packId: string,
  pathAndQuery: string
): Promise<{ response: Response; url: string }> => {
  let lastError: unknown;
  let lastResult: { response: Response; url: string } | undefined;

  for (const host of ICONIFY_API_HOSTS) {
    const url = `${host}${pathAndQuery}`;
    try {
      const response = await fetchFn(url);
      // Retry mirrors only on transient 429 rate-limit or 5xx upstream responses.
      if (
        response.ok ||
        (response.status >= 400 && response.status < 500 && response.status !== 429)
      ) {
        return { response, url };
      }
      lastResult = { response, url };
    } catch (error) {
      lastError = error;
    }
  }

  if (lastResult) {
    return lastResult;
  }

  const message = lastError instanceof Error ? lastError.message : String(lastError);
  throw new PackFetchError(
    packId,
    `Network error fetching "${ICONIFY_API_HOSTS[0]}${pathAndQuery}": ${message}`
  );
};

/**
 * Assembles standalone `<svg>` markup for an icon or alias from an Iconify batched
 * JSON payload (`/<collection>.json?icons=...`).
 */
const buildSvgFromIconifyJson = (
  payload: IconifyJsonPayload,
  iconName: string
): string | undefined => {
  const iconsMap = payload.icons;
  if (!iconsMap || typeof iconsMap !== 'object') {
    return undefined;
  }

  let data = Object.hasOwn(iconsMap, iconName) ? iconsMap[iconName] : undefined;
  let aliasMeta: IconifyJsonAliasData | undefined;

  if (!data && payload.aliases && typeof payload.aliases === 'object') {
    const alias = Object.hasOwn(payload.aliases, iconName) ? payload.aliases[iconName] : undefined;
    if (alias && typeof alias.parent === 'string' && Object.hasOwn(iconsMap, alias.parent)) {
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

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}" width="${width}" height="${height}">${data.body}</svg>`;
};

/**
 * Fetches SVG markup for all curated collection slugs in a single batched Iconify
 * JSON request (`/<collection>.json?icons=...`), returning any resolved entries.
 */
const fetchIconifyBatch = async (
  fetchFn: typeof fetch,
  packId: string,
  collection: string,
  slugs: readonly string[]
): Promise<Map<string, FetchedSvgResult>> => {
  const svgs = new Map<string, FetchedSvgResult>();
  if (slugs.length === 0) {
    return svgs;
  }

  const iconsParam = slugs.map((slug) => encodeURIComponent(slug)).join(',');
  const batchPath = `/${encodeURIComponent(collection)}.json?icons=${iconsParam}`;

  try {
    const { response, url } = await fetchIconifyWithFallback(fetchFn, packId, batchPath);
    if (!response.ok) {
      return svgs;
    }

    const payload = (await response.json()) as IconifyJsonPayload;
    if (!payload || typeof payload !== 'object') {
      return svgs;
    }

    for (const slug of slugs) {
      const assembled = buildSvgFromIconifyJson(payload, slug);
      if (assembled) {
        svgs.set(slug, { rawSvg: assembled, sourceUrl: url });
      }
    }
  } catch {
    // Fall back gracefully to per-icon SVG fetches if batched JSON fails or is non-JSON.
  }

  return svgs;
};

/**
 * Fetches a curated Iconify pack via the batched JSON endpoint first and falls back
 * to per-icon `.svg` fetches across official mirror hosts for any missing entries.
 */
const fetchIconifyCuratedPack = async (
  fetchFn: typeof fetch,
  packId: string,
  collection: string,
  entries: readonly IconifyCuratedEntry[]
): Promise<{ icons: PackIcon[] }> => {
  const batchSvgs = await fetchIconifyBatch(
    fetchFn,
    packId,
    collection,
    entries.map((entry) => entry.slug)
  );

  const icons = await mapWithConcurrency(entries, FETCH_CONCURRENCY, async (entry) => {
    let resolved = batchSvgs.get(entry.slug);
    if (!resolved) {
      const iconPath = `/${encodeURIComponent(collection)}/${encodeURIComponent(entry.slug)}.svg`;
      const { response, url } = await fetchIconifyWithFallback(fetchFn, packId, iconPath);
      if (!response.ok) {
        throw new PackFetchError(
          packId,
          `Upstream request to "${url}" failed with HTTP ${response.status}.`
        );
      }
      const rawSvg = await response.text();
      resolved = { rawSvg, sourceUrl: url };
    }

    assertValidSvg(packId, resolved.sourceUrl, resolved.rawSvg);

    return {
      id: `${packId}:${entry.slug}`,
      name: entry.name,
      category: entry.category,
      keywords: [...entry.keywords],
      url: toSvgDataUrl(resolved.rawSvg),
      isIsometric: false
    };
  });

  return { icons };
};

/** Built-in registry of curated redistributable icon packs supported by Draftcube. */
export const CURATED_PACKS: readonly CuratedPackDefinition[] = [
  {
    id: 'cloud-native-isometric',
    name: 'Cloud Native Isometric',
    description:
      'Isometric Kubernetes, CNCF, and cloud-native infrastructure architecture icons stored unmodified per CC BY-ND 4.0.',
    license: 'CC BY-ND 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-nd/4.0/',
    attribution: 'Florian Judith & Marie Dao (github.com/fjudith/cloud-native-isometric-icons)',
    sourceUrl: 'https://github.com/fjudith/cloud-native-isometric-icons',
    noDerivatives: true,
    fetchPack: fetchCloudNativeIsometricPack
  },
  {
    id: 'simple-icons-infra',
    name: 'Simple Icons — Infrastructure',
    description:
      'Curated monochrome infrastructure, database, container, observability, and cloud provider icons from Simple Icons.',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'Simple Icons Contributors (simpleicons.org)',
    sourceUrl: 'https://github.com/simple-icons/simple-icons',
    noDerivatives: false,
    fetchPack: (fetchFn) =>
      fetchIconifyCuratedPack(
        fetchFn,
        'simple-icons-infra',
        'simple-icons',
        SIMPLE_ICONS_INFRA_ENTRIES
      )
  },
  {
    id: 'open-tech-logos',
    name: 'Open Tech & Cloud Logos',
    description:
      'Curated full-color cloud, container, database, and developer stack logos from SVG Porn / Iconify Logos.',
    license: 'CC0-1.0',
    licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
    attribution: 'SVG Porn / Iconify Logos (CC0-1.0)',
    sourceUrl: 'https://github.com/gilbarbara/logos',
    noDerivatives: false,
    fetchPack: (fetchFn) =>
      fetchIconifyCuratedPack(fetchFn, 'open-tech-logos', 'logos', OPEN_TECH_LOGO_ENTRIES)
  }
];

const CURATED_PACK_MAP = new Map<string, CuratedPackDefinition>(
  CURATED_PACKS.map((pack) => [pack.id, pack])
);

/**
 * Filesystem-backed icon pack manager persisting pack manifests atomically under `<dataDir>/packs/<id>.json`.
 */
export class FileSystemPackManager implements PackManager {
  private readonly packsDir: string;
  private readonly fetchFn: typeof fetch;
  private readonly locks = new Map<string, Promise<void>>();

  /**
   * Creates a `FileSystemPackManager`.
   *
   * @param options - Storage root directory and optional `fetchFn` override for offline testing.
   */
  constructor(options: FileSystemPackManagerOptions) {
    this.packsDir = path.join(path.resolve(options.dataDir), 'packs');
    this.fetchFn = options.fetchFn ?? fetch;
  }

  /** Returns the canonical `<dataDir>/packs` directory path. */
  getPacksDir(): string {
    return this.packsDir;
  }

  async listPacks(): Promise<PackSummary[]> {
    const installedPacks = await this.readAllInstalledPacks();
    const installedById = new Map(installedPacks.map((pack) => [pack.id, pack]));

    const curatedSummaries: PackSummary[] = CURATED_PACKS.map((curated) => {
      const installed = installedById.get(curated.id);
      return {
        id: curated.id,
        name: curated.name,
        description: curated.description,
        license: curated.license,
        licenseUrl: curated.licenseUrl,
        attribution: curated.attribution,
        sourceUrl: curated.sourceUrl,
        noDerivatives: curated.noDerivatives,
        curated: true,
        installed: Boolean(installed),
        iconCount: installed ? installed.icons.length : 0,
        ...(installed ? { installedAt: installed.installedAt } : {})
      };
    });

    const extraSummaries: PackSummary[] = installedPacks
      .filter((pack) => !CURATED_PACK_MAP.has(pack.id))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((pack) => ({
        id: pack.id,
        name: pack.name,
        description: pack.description,
        license: pack.license,
        licenseUrl: pack.licenseUrl,
        attribution: pack.attribution,
        sourceUrl: pack.sourceUrl,
        noDerivatives: pack.noDerivatives,
        curated: false,
        installed: true,
        iconCount: pack.icons.length,
        installedAt: pack.installedAt
      }));

    return [...curatedSummaries, ...extraSummaries];
  }

  async getInstalledPack(id: string): Promise<InstalledIconPack | null> {
    const filePath = this.resolveSafePath(id);
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return InstalledIconPackSchema.parse(JSON.parse(raw));
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return null;
      }
      throw error;
    }
  }

  async installCuratedPack(id: string): Promise<InstalledIconPack> {
    this.resolveSafePath(id);
    const definition = CURATED_PACK_MAP.get(id);
    if (!definition) {
      throw new UnknownCuratedPackError(id);
    }

    const fetched = await definition.fetchPack(this.fetchFn);
    const pack: InstalledIconPack = InstalledIconPackSchema.parse({
      id: definition.id,
      name: definition.name,
      description: definition.description,
      license: definition.license,
      licenseUrl: definition.licenseUrl,
      attribution: definition.attribution,
      sourceUrl: definition.sourceUrl,
      noDerivatives: definition.noDerivatives,
      installedAt: new Date().toISOString(),
      ...(fetched.readme !== undefined ? { readme: fetched.readme } : {}),
      icons: fetched.icons
    });

    return this.writePackAtomic(pack);
  }

  async saveCustomPack(pack: InstalledIconPack): Promise<InstalledIconPack> {
    const validated = InstalledIconPackSchema.parse(pack);
    return this.writePackAtomic(validated);
  }

  async removePack(id: string): Promise<boolean> {
    const filePath = this.resolveSafePath(id);
    return this.withLock(id, async () => {
      try {
        await fs.unlink(filePath);
        return true;
      } catch (error) {
        if (isErrnoException(error) && error.code === 'ENOENT') {
          return false;
        }
        throw error;
      }
    });
  }

  private async writePackAtomic(pack: InstalledIconPack): Promise<InstalledIconPack> {
    const filePath = this.resolveSafePath(pack.id);
    return this.withLock(pack.id, async () => {
      await fs.mkdir(this.packsDir, { recursive: true });
      const tempPath = path.join(this.packsDir, `${path.basename(filePath)}.tmp.${randomUUID()}`);
      const serialized = JSON.stringify(pack, null, 2);

      try {
        await fs.writeFile(tempPath, serialized, 'utf-8');
        await fs.rename(tempPath, filePath);
      } catch (error) {
        await fs.unlink(tempPath).catch(() => undefined);
        throw error;
      }
      return pack;
    });
  }

  private async readAllInstalledPacks(): Promise<InstalledIconPack[]> {
    let entries: string[];
    try {
      entries = await fs.readdir(this.packsDir);
    } catch (error) {
      if (isErrnoException(error) && error.code === 'ENOENT') {
        return [];
      }
      throw error;
    }

    const packs: InstalledIconPack[] = [];
    for (const entry of entries) {
      if (!entry.endsWith('.json')) {
        continue;
      }
      const id = entry.slice(0, -'.json'.length);
      if (!safeIdSchema.safeParse(id).success) {
        continue;
      }
      const pack = await this.getInstalledPack(id);
      if (pack) {
        packs.push(pack);
      }
    }
    return packs;
  }

  private resolveSafePath(id: string): string {
    if (!safeIdSchema.safeParse(id).success) {
      throw new InvalidIdError(id);
    }
    const resolvedBase = path.resolve(this.packsDir);
    const resolvedTarget = path.resolve(resolvedBase, `${id}.json`);
    if (!resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)) {
      throw new InvalidIdError(id);
    }
    return resolvedTarget;
  }

  private async withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.locks.set(key, chained);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.locks.get(key) === chained) {
        this.locks.delete(key);
      }
    }
  }
}
