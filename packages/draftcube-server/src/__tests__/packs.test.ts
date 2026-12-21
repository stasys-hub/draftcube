import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createServerApp } from '../app.js';
import {
  CURATED_PACKS,
  FileSystemPackManager,
  type InstalledIconPack,
  PackFetchError,
  type PackSummary,
  UnknownCuratedPackError
} from '../packs/packManager.js';
import { FileSystemStorage, InvalidIdError } from '../storage/fsStorage.js';

const RAW_POD_SVG =
  '<?xml version="1.0" encoding="UTF-8"?>\n<!-- CC BY-ND 4.0 Original -->\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M8 8h48v48H8z" fill="#326ce5"/></svg>\n';
const RAW_INGRESS_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="20" fill="#0ea5e9"/></svg>';
const RAW_README =
  '# Cloud Native Isometric Icons\n\nLicensed under CC BY-ND 4.0 by Florian Judith & Marie Dao.\n';

const decodeSvgDataUrl = (dataUrl: string): string => {
  const prefix = 'data:image/svg+xml;charset=utf-8,';
  expect(dataUrl.startsWith(prefix)).toBe(true);
  return decodeURIComponent(dataUrl.slice(prefix.length));
};

const createMockFetch = (options: { failIconify?: boolean } = {}): typeof fetch => {
  return async (input) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url === 'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg') {
      return new Response(
        JSON.stringify([
          {
            name: 'pod.svg',
            type: 'file',
            download_url:
              'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/pod.svg'
          },
          {
            name: 'ingress.svg',
            type: 'file',
            download_url:
              'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/ingress.svg'
          },
          {
            name: 'notes.txt',
            type: 'file',
            download_url:
              'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/notes.txt'
          }
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (
      url ===
      'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/README.md'
    ) {
      return new Response(RAW_README, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }

    if (
      url ===
      'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/pod.svg'
    ) {
      return new Response(RAW_POD_SVG, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' }
      });
    }

    if (
      url ===
      'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/ingress.svg'
    ) {
      return new Response(RAW_INGRESS_SVG, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' }
      });
    }

    if (url.startsWith('https://api.iconify.design/')) {
      if (options.failIconify) {
        return new Response('Upstream Unavailable', { status: 503 });
      }
      const slug = path.basename(new URL(url).pathname, '.svg');
      return new Response(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" data-slug="${slug}"><rect width="24" height="24"/></svg>`,
        { status: 200, headers: { 'Content-Type': 'image/svg+xml' } }
      );
    }

    return new Response('Not Found', { status: 404 });
  };
};

describe('FileSystemPackManager & /api/packs', () => {
  const tempDirs: string[] = [];

  const createTempDir = async (): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-packs-test-'));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        await fs.rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('installs cloud-native-isometric with byte-for-byte unmodified SVGs, README, and CC BY-ND 4.0 attribution', async () => {
    const dataDir = await createTempDir();
    const manager = new FileSystemPackManager({
      dataDir,
      fetchFn: createMockFetch()
    });

    const installed = await manager.installCuratedPack('cloud-native-isometric');

    expect(installed.id).toBe('cloud-native-isometric');
    expect(installed.license).toBe('CC BY-ND 4.0');
    expect(installed.licenseUrl).toBe('https://creativecommons.org/licenses/by-nd/4.0/');
    expect(installed.attribution).toBe(
      'Florian Judith & Marie Dao (github.com/fjudith/cloud-native-isometric-icons)'
    );
    expect(installed.noDerivatives).toBe(true);
    expect(installed.readme).toBe(RAW_README);
    expect(installed.icons).toHaveLength(2);

    const podIcon = installed.icons.find((icon) => icon.id === 'cloud-native-isometric:pod');
    const ingressIcon = installed.icons.find(
      (icon) => icon.id === 'cloud-native-isometric:ingress'
    );
    expect(podIcon).toBeDefined();
    expect(ingressIcon).toBeDefined();
    expect(podIcon?.isIsometric).toBe(true);
    expect(decodeSvgDataUrl(podIcon?.url ?? '')).toBe(RAW_POD_SVG);
    expect(decodeSvgDataUrl(ingressIcon?.url ?? '')).toBe(RAW_INGRESS_SVG);

    const persisted = await manager.getInstalledPack('cloud-native-isometric');
    expect(persisted).toEqual(installed);
  });

  it('installs simple-icons-infra and open-tech-logos, reports listPacks counts, and removes packs cleanly', async () => {
    const dataDir = await createTempDir();
    const manager = new FileSystemPackManager({
      dataDir,
      fetchFn: createMockFetch()
    });

    const initialPacks = await manager.listPacks();
    expect(initialPacks).toHaveLength(CURATED_PACKS.length);
    expect(initialPacks.every((pack) => !pack.installed && pack.iconCount === 0)).toBe(true);

    const simpleIcons = await manager.installCuratedPack('simple-icons-infra');
    expect(simpleIcons.license).toBe('CC0-1.0');
    expect(simpleIcons.noDerivatives).toBe(false);
    expect(simpleIcons.icons).toHaveLength(24);
    expect(simpleIcons.icons[0]?.isIsometric).toBe(false);

    const openLogos = await manager.installCuratedPack('open-tech-logos');
    expect(openLogos.license).toBe('CC0-1.0');
    expect(openLogos.icons).toHaveLength(18);

    const customPack = await manager.saveCustomPack({
      id: 'team-custom-pack',
      name: 'Team Custom Pack',
      description: 'Internal architecture symbols',
      license: 'MIT',
      licenseUrl: 'https://opensource.org/licenses/MIT',
      attribution: 'Internal Team',
      sourceUrl: 'https://example.com/team-icons',
      noDerivatives: false,
      installedAt: new Date().toISOString(),
      icons: [
        {
          id: 'team-custom-pack:gateway',
          name: 'Gateway',
          category: 'network',
          keywords: ['gateway'],
          url: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3C%2Fsvg%3E',
          isIsometric: false
        }
      ]
    });
    expect(customPack.id).toBe('team-custom-pack');

    const afterInstall = await manager.listPacks();
    const simpleSummary = afterInstall.find((pack) => pack.id === 'simple-icons-infra');
    const customSummary = afterInstall.find((pack) => pack.id === 'team-custom-pack');
    expect(simpleSummary?.installed).toBe(true);
    expect(simpleSummary?.iconCount).toBe(24);
    expect(simpleSummary?.installedAt).toBe(simpleIcons.installedAt);
    expect(customSummary?.curated).toBe(false);
    expect(customSummary?.installed).toBe(true);
    expect(customSummary?.iconCount).toBe(1);

    const removed = await manager.removePack('simple-icons-infra');
    expect(removed).toBe(true);
    expect(await manager.removePack('simple-icons-infra')).toBe(false);
    expect(await manager.getInstalledPack('simple-icons-infra')).toBeNull();

    const afterRemove = await manager.listPacks();
    const removedSummary = afterRemove.find((pack) => pack.id === 'simple-icons-infra');
    expect(removedSummary?.installed).toBe(false);
    expect(removedSummary?.iconCount).toBe(0);
  });

  it('rejects path traversal IDs, unknown curated IDs, and upstream fetch failures', async () => {
    const dataDir = await createTempDir();
    const manager = new FileSystemPackManager({
      dataDir,
      fetchFn: createMockFetch({ failIconify: true })
    });

    await expect(manager.getInstalledPack('../evil')).rejects.toBeInstanceOf(InvalidIdError);
    await expect(manager.installCuratedPack('../evil')).rejects.toBeInstanceOf(InvalidIdError);
    await expect(manager.removePack('../evil')).rejects.toBeInstanceOf(InvalidIdError);
    await expect(manager.installCuratedPack('nonexistent-pack')).rejects.toBeInstanceOf(
      UnknownCuratedPackError
    );
    await expect(manager.installCuratedPack('simple-icons-infra')).rejects.toBeInstanceOf(
      PackFetchError
    );
  });

  it('serves /api/packs CRUD endpoints and enforces Bearer AUTH_TOKEN when configured', async () => {
    const dataDir = await createTempDir();
    const storage = new FileSystemStorage(dataDir);
    const packManager = new FileSystemPackManager({
      dataDir,
      fetchFn: createMockFetch()
    });
    const app = createServerApp({
      storage,
      packManager,
      silent: true
    });

    // List packs initially
    const listRes = await app.request('/api/packs');
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { packs: PackSummary[] };
    expect(listBody.packs).toHaveLength(3);
    expect(listBody.packs.every((pack) => !pack.installed)).toBe(true);

    // Install curated pack
    const installRes = await app.request('/api/packs/cloud-native-isometric/install', {
      method: 'POST'
    });
    expect(installRes.status).toBe(201);
    const installed = (await installRes.json()) as InstalledIconPack;
    expect(installed.id).toBe('cloud-native-isometric');
    expect(installed.license).toBe('CC BY-ND 4.0');
    expect(installed.readme).toBe(RAW_README);

    // Get installed pack
    const getRes = await app.request('/api/packs/cloud-native-isometric');
    expect(getRes.status).toBe(200);
    const fetched = (await getRes.json()) as InstalledIconPack;
    expect(fetched.icons).toHaveLength(2);

    // Error handling: unknown curated pack (404), invalid ID (400)
    const unknownInstallRes = await app.request('/api/packs/does-not-exist/install', {
      method: 'POST'
    });
    expect(unknownInstallRes.status).toBe(404);

    const invalidIdRes = await app.request('/api/packs/..%2Fevil');
    expect(invalidIdRes.status).toBe(400);

    // Delete installed pack
    const deleteRes = await app.request('/api/packs/cloud-native-isometric', {
      method: 'DELETE'
    });
    expect(deleteRes.status).toBe(204);

    const getMissingRes = await app.request('/api/packs/cloud-native-isometric');
    expect(getMissingRes.status).toBe(404);

    const deleteMissingRes = await app.request('/api/packs/cloud-native-isometric', {
      method: 'DELETE'
    });
    expect(deleteMissingRes.status).toBe(404);

    // Upstream failure maps to 502
    const failingApp = createServerApp({
      storage,
      packManager: new FileSystemPackManager({
        dataDir,
        fetchFn: createMockFetch({ failIconify: true })
      }),
      silent: true
    });
    const upstreamFailRes = await failingApp.request('/api/packs/simple-icons-infra/install', {
      method: 'POST'
    });
    expect(upstreamFailRes.status).toBe(502);

    // Auth enforcement
    const authApp = createServerApp({
      storage,
      packManager,
      authToken: 'secret-pack-token',
      silent: true
    });

    const unauthList = await authApp.request('/api/packs');
    expect(unauthList.status).toBe(401);
    expect(unauthList.headers.get('www-authenticate')).toBe('Bearer');

    const unauthInstall = await authApp.request('/api/packs/cloud-native-isometric/install', {
      method: 'POST'
    });
    expect(unauthInstall.status).toBe(401);

    const authHeaders = { Authorization: 'Bearer secret-pack-token' };
    const authInstall = await authApp.request('/api/packs/cloud-native-isometric/install', {
      method: 'POST',
      headers: authHeaders
    });
    expect(authInstall.status).toBe(201);

    const authGet = await authApp.request('/api/packs/cloud-native-isometric', {
      headers: authHeaders
    });
    expect(authGet.status).toBe(200);

    const authDelete = await authApp.request('/api/packs/cloud-native-isometric', {
      method: 'DELETE',
      headers: authHeaders
    });
    expect(authDelete.status).toBe(204);
  });

  it('discovers cloud-native-isometric via recursive Git Trees with subdirectories, caps at 150, deduplicates IDs, and preserves CC BY-ND bytes', async () => {
    const dataDir = await createTempDir();
    const requestedUrls: string[] = [];

    const treeEntries: Array<{ path: string; type: string }> = [
      { path: 'README.md', type: 'blob' },
      { path: 'svg/compute', type: 'tree' },
      { path: 'svg/pod.svg', type: 'blob' },
      { path: 'svg/compute/deployment.svg', type: 'blob' },
      // Duplicate basename in another subdirectory should deduplicate safely by icon ID.
      { path: 'svg/kubernetes/deployment.svg', type: 'blob' },
      { path: 'svg/networking/nested/ingress.svg', type: 'blob' }
    ];

    // Add extra entries to verify the 150-icon cap on Git Trees discovery.
    for (let i = 0; i < 160; i += 1) {
      treeEntries.push({ path: `svg/extra/node-${i}.svg`, type: 'blob' });
    }

    const fetchMock: typeof fetch = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (
        url ===
        'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/git/trees/master?recursive=1'
      ) {
        return new Response('Rate limited', { status: 403 });
      }

      if (
        url ===
        'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/git/trees/main?recursive=1'
      ) {
        return new Response(JSON.stringify({ tree: treeEntries }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      if (
        url ===
        'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/master/README.md'
      ) {
        return new Response(RAW_README, { status: 200, headers: { 'Content-Type': 'text/plain' } });
      }

      if (
        url ===
        'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/pod.svg'
      ) {
        return new Response(RAW_POD_SVG, { status: 200 });
      }

      if (
        url ===
        'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/networking/nested/ingress.svg'
      ) {
        return new Response(RAW_INGRESS_SVG, { status: 200 });
      }

      if (
        url.startsWith(
          'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/'
        )
      ) {
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64"/></svg>',
          { status: 200 }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const manager = new FileSystemPackManager({ dataDir, fetchFn: fetchMock });
    const installed = await manager.installCuratedPack('cloud-native-isometric');

    // Should not fall back to /contents/svg when Git Trees succeeds.
    expect(requestedUrls.some((url) => url.includes('/contents/svg'))).toBe(false);
    // 150 collected entries minus 1 duplicate ID ('deployment') = 149 unique icons.
    expect(installed.icons).toHaveLength(149);
    expect(new Set(installed.icons.map((icon) => icon.id)).size).toBe(installed.icons.length);
    expect(installed.readme).toBe(RAW_README);

    const pod = installed.icons.find((icon) => icon.id === 'cloud-native-isometric:pod');
    const deployment = installed.icons.find(
      (icon) => icon.id === 'cloud-native-isometric:deployment'
    );
    const ingress = installed.icons.find((icon) => icon.id === 'cloud-native-isometric:ingress');

    expect(pod?.category).toBe('cloud-native');
    expect(decodeSvgDataUrl(pod?.url ?? '')).toBe(RAW_POD_SVG);
    expect(deployment?.category).toBe('compute');
    expect(ingress?.category).toBe('networking');
    expect(decodeSvgDataUrl(ingress?.url ?? '')).toBe(RAW_INGRESS_SVG);
  });

  it('falls back from Git Trees to recursive /contents/svg traversal up to depth <= 1', async () => {
    const dataDir = await createTempDir();
    const requestedUrls: string[] = [];

    const fetchMock: typeof fetch = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      if (url.includes('/git/trees/')) {
        // Return 0 SVGs on master and 500 on main to force /contents/svg fallback.
        if (url.includes('/master')) {
          return new Response(JSON.stringify({ tree: [{ path: 'README.md', type: 'blob' }] }), {
            status: 200
          });
        }
        return new Response('Upstream error', { status: 500 });
      }

      if (
        url === 'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg'
      ) {
        return new Response(
          JSON.stringify([
            {
              name: 'pod.svg',
              type: 'file',
              download_url:
                'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/pod.svg'
            },
            {
              name: 'Networking',
              type: 'dir',
              url: 'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg/Networking'
            }
          ]),
          { status: 200 }
        );
      }

      if (
        url ===
        'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg/Networking'
      ) {
        return new Response(
          JSON.stringify([
            {
              name: 'ingress.svg',
              type: 'file',
              download_url:
                'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/Networking/ingress.svg'
            },
            {
              name: 'too-deep',
              type: 'dir',
              url: 'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/contents/svg/Networking/too-deep'
            }
          ]),
          { status: 200 }
        );
      }

      if (
        url ===
        'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/pod.svg'
      ) {
        return new Response(RAW_POD_SVG, { status: 200 });
      }

      if (
        url ===
        'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/main/svg/Networking/ingress.svg'
      ) {
        return new Response(RAW_INGRESS_SVG, { status: 200 });
      }

      return new Response('Not Found', { status: 404 });
    };

    const manager = new FileSystemPackManager({ dataDir, fetchFn: fetchMock });
    const installed = await manager.installCuratedPack('cloud-native-isometric');

    expect(installed.icons).toHaveLength(2);
    expect(installed.icons.find((i) => i.id === 'cloud-native-isometric:pod')?.category).toBe(
      'cloud-native'
    );
    expect(installed.icons.find((i) => i.id === 'cloud-native-isometric:ingress')?.category).toBe(
      'networking'
    );
    // Depth > 1 directory must not be traversed.
    expect(requestedUrls.some((url) => url.includes('too-deep'))).toBe(false);
  });

  it('uses Iconify batched JSON with aliases, mirror host fallback on 429/5xx/network errors, and per-icon SVG fallback', async () => {
    const dataDir = await createTempDir();
    const requestedUrls: string[] = [];

    const fetchMock: typeof fetch = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);

      // Batched JSON: primary returns 429, simplesvg throws network error, unisvg returns 200 JSON.
      if (url.startsWith('https://api.iconify.design/logos.json?icons=')) {
        return new Response('Too Many Requests', { status: 429 });
      }
      if (url.startsWith('https://api.simplesvg.com/logos.json?icons=')) {
        throw new TypeError('fetch failed');
      }
      if (url.startsWith('https://api.unisvg.com/logos.json?icons=')) {
        const parsedUrl = new URL(url);
        const slugs = (parsedUrl.searchParams.get('icons') ?? '').split(',').filter(Boolean);
        const icons: Record<string, { body: string; width?: number; height?: number }> = {};

        for (const slug of slugs) {
          // Omit 'cloudflare-icon' to verify per-icon fallback and resolve 'react' via alias.
          if (slug === 'cloudflare-icon' || slug === 'react') {
            continue;
          }
          icons[slug] = {
            body: `<path d="M0 0h24v24H0z" data-batch="${slug}"/>`,
            width: 32,
            height: 32
          };
        }

        return new Response(
          JSON.stringify({
            width: 24,
            height: 24,
            icons,
            aliases: {
              react: {
                parent: 'aws',
                width: 48,
                height: 48,
                left: 1,
                top: 2
              }
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      // Per-icon fallback for omitted 'cloudflare-icon': primary 503 -> simplesvg 200.
      if (url === 'https://api.iconify.design/logos/cloudflare-icon.svg') {
        return new Response('Bad Gateway', { status: 502 });
      }
      if (url === 'https://api.simplesvg.com/logos/cloudflare-icon.svg') {
        return new Response(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" data-fallback="cf"><circle cx="12" cy="12" r="10"/></svg>',
          { status: 200, headers: { 'Content-Type': 'image/svg+xml' } }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const manager = new FileSystemPackManager({ dataDir, fetchFn: fetchMock });
    const installed = await manager.installCuratedPack('open-tech-logos');

    expect(installed.icons).toHaveLength(18);

    const awsIcon = installed.icons.find((icon) => icon.id === 'open-tech-logos:aws');
    const reactIcon = installed.icons.find((icon) => icon.id === 'open-tech-logos:react');
    const cfIcon = installed.icons.find((icon) => icon.id === 'open-tech-logos:cloudflare-icon');

    expect(decodeSvgDataUrl(awsIcon?.url ?? '')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32"><path d="M0 0h24v24H0z" data-batch="aws"/></svg>'
    );
    expect(decodeSvgDataUrl(reactIcon?.url ?? '')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="1 2 48 48" width="48" height="48"><path d="M0 0h24v24H0z" data-batch="aws"/></svg>'
    );
    expect(decodeSvgDataUrl(cfIcon?.url ?? '')).toContain('data-fallback="cf"');

    // Only the omitted 'cloudflare-icon' should trigger per-icon .svg requests.
    const perIconRequests = requestedUrls.filter((url) => url.endsWith('.svg'));
    expect(perIconRequests).toEqual([
      'https://api.iconify.design/logos/cloudflare-icon.svg',
      'https://api.simplesvg.com/logos/cloudflare-icon.svg'
    ]);
  });

  it('rejects unsafe script content inside Iconify batched JSON payloads via assertValidSvg', async () => {
    const dataDir = await createTempDir();

    const fetchMock: typeof fetch = async (input) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.startsWith('https://api.iconify.design/logos.json?icons=')) {
        return new Response(
          JSON.stringify({
            width: 24,
            height: 24,
            icons: {
              aws: { body: '<script>alert(1)</script><path d="M0 0h10v10"/>' }
            }
          }),
          { status: 200 }
        );
      }

      return new Response('Not Found', { status: 404 });
    };

    const manager = new FileSystemPackManager({ dataDir, fetchFn: fetchMock });
    await expect(manager.installCuratedPack('open-tech-logos')).rejects.toBeInstanceOf(
      PackFetchError
    );
  });

  it('allows XML standalone="no" in cloud-native-isometric SVGs while still rejecting event handlers and forbidden tags', async () => {
    const standaloneSvg =
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64"/></svg>';

    const makeMockFetch = (svgBody: string): typeof fetch => {
      return async (input) => {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (
          url ===
          'https://api.github.com/repos/fjudith/cloud-native-isometric-icons/git/trees/master?recursive=1'
        ) {
          return new Response(
            JSON.stringify({
              tree: [{ path: 'svg/sample/pod.svg', type: 'blob' }]
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.endsWith('/svg/sample/pod.svg')) {
          return new Response(svgBody, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      };
    };

    const validDir = await createTempDir();
    const validManager = new FileSystemPackManager({
      dataDir: validDir,
      fetchFn: makeMockFetch(standaloneSvg)
    });
    const installed = await validManager.installCuratedPack('cloud-native-isometric');
    expect(installed.icons).toHaveLength(1);
    expect(decodeSvgDataUrl(installed.icons[0]?.url ?? '')).toBe(standaloneSvg);

    for (const unsafeSvg of [
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject></foreignObject></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><iframe src="about:blank"></iframe></svg>'
    ]) {
      const unsafeDir = await createTempDir();
      const unsafeManager = new FileSystemPackManager({
        dataDir: unsafeDir,
        fetchFn: makeMockFetch(unsafeSvg)
      });
      await expect(
        unsafeManager.installCuratedPack('cloud-native-isometric')
      ).rejects.toBeInstanceOf(PackFetchError);
    }
  });
});
