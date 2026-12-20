import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getAllIconPacks, unregisterIconPack } from '@/services/iconPacks';
import {
  CURATED_PACK_CATALOG,
  fetchIconifyIconAsCustomIcon,
  hydrateInstalledPacks,
  INSTALLED_PACKS_STORAGE_KEY,
  installPack,
  OPEN_ICONIFY_SETS,
  searchOpenIconifyIcons,
  uninstallPack
} from '@/services/packInstaller';

const createJsonResponse = (body: unknown, status = 200): Response => {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
};

const createTextResponse = (body: string, status = 200): Response => {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain' }
  });
};

describe('packInstaller service', () => {
  const registeredPackIds: string[] = [];

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    for (const packId of registeredPackIds.splice(0)) {
      unregisterIconPack(packId);
    }
    for (const curated of CURATED_PACK_CATALOG) {
      unregisterIconPack(curated.id);
    }
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('installs cloud-native-isometric in local mode with unmodified SVGs, attribution, CC BY-ND 4.0, and README.md', async () => {
    const rawPodSvg =
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n' +
      '<!-- Upstream CC BY-ND 4.0 Asset -->\n' +
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" data-custom="preserve-me">' +
      '<metadata>Florian Judith &amp; Marie Dao</metadata>' +
      '<polygon points="50,5 95,28 50,50 5,28" fill="#326ce5"/>' +
      '</svg>';
    const readmeContent =
      '# Cloud Native Isometric Icons\n\nLicensed under CC BY-ND 4.0 by Florian Judith & Marie Dao.';

    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.includes('/contents/svg')) {
        return createJsonResponse([
          {
            name: 'k8s-pod.svg',
            type: 'file',
            download_url:
              'https://raw.githubusercontent.com/fjudith/cloud-native-isometric-icons/master/svg/k8s-pod.svg'
          }
        ]);
      }
      if (url.endsWith('/k8s-pod.svg')) {
        return createTextResponse(rawPodSvg);
      }
      if (url.includes('/contents/README.md')) {
        return createJsonResponse({
          encoding: 'base64',
          content: btoa(readmeContent)
        });
      }
      return createTextResponse('Not Found', 404);
    });

    const installed = await installPack('cloud-native-isometric', {
      serverAvailable: false,
      fetchFn: fetchMock as unknown as typeof fetch
    });
    registeredPackIds.push(installed.id);

    expect(installed.id).toBe('cloud-native-isometric');
    expect(installed.license).toBe('CC BY-ND 4.0');
    expect(installed.licenseUrl).toBe('https://creativecommons.org/licenses/by-nd/4.0/');
    expect(installed.attribution).toBe('Florian Judith & Marie Dao');
    expect(installed.noDerivatives).toBe(true);
    expect(installed.readme).toBe(readmeContent);
    expect(installed.icons).toHaveLength(1);

    const podIcon = installed.icons[0];
    expect(podIcon).toBeDefined();
    expect(podIcon?.url?.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decodedSvg = decodeURIComponent(
      (podIcon?.url ?? '').slice('data:image/svg+xml;charset=utf-8,'.length)
    );
    // Strict CC BY-ND 4.0 check: upstream SVG bytes must remain unmodified.
    expect(decodedSvg).toBe(rawPodSvg);

    expect(getAllIconPacks().some((pack) => pack.id === 'cloud-native-isometric')).toBe(true);
    expect(localStorage.getItem(INSTALLED_PACKS_STORAGE_KEY)).toContain('cloud-native-isometric');

    // Hydrate from localStorage after unregistering from in-memory registry.
    unregisterIconPack('cloud-native-isometric');
    expect(getAllIconPacks().some((pack) => pack.id === 'cloud-native-isometric')).toBe(false);

    const hydrated = await hydrateInstalledPacks({ serverAvailable: false });
    expect(hydrated.map((p) => p.id)).toEqual(['cloud-native-isometric']);
    expect(getAllIconPacks().some((pack) => pack.id === 'cloud-native-isometric')).toBe(true);
  });

  it('installs, hydrates, and uninstalls packs in server mode with Bearer token header', async () => {
    localStorage.setItem('draftcube-auth-token', 'secret-bearer-token');

    const serverPackPayload = {
      id: 'simple-icons-infra',
      name: 'Simple Icons — Infrastructure',
      license: 'CC0-1.0',
      licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
      attribution: 'Simple Icons Contributors',
      noDerivatives: false,
      icons: [
        {
          id: 'simple-icons-infra:postgresql',
          name: 'PostgreSQL',
          packId: 'simple-icons-infra',
          category: 'database',
          keywords: ['postgres', 'sql'],
          accentColor: '#a78bfa',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>'
        }
      ]
    };

    const requests: Array<{ url: string; method: string; auth: string | null }> = [];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        requests.push({ url, method, auth: headers.get('Authorization') });

        if (url === '/api/packs/simple-icons-infra/install' && method === 'POST') {
          return createJsonResponse({ pack: serverPackPayload });
        }
        if (url === '/api/packs' && method === 'GET') {
          return createJsonResponse({
            packs: [{ id: 'simple-icons-infra', installed: true }]
          });
        }
        if (url === '/api/packs/simple-icons-infra' && method === 'GET') {
          return createJsonResponse(serverPackPayload);
        }
        if (url === '/api/packs/simple-icons-infra' && method === 'DELETE') {
          return createJsonResponse({ ok: true });
        }
        return createTextResponse('Unexpected request', 404);
      }
    );

    const installed = await installPack('simple-icons-infra', {
      serverAvailable: true,
      fetchFn: fetchMock as unknown as typeof fetch
    });
    registeredPackIds.push(installed.id);

    expect(installed.icons).toHaveLength(1);
    expect(getAllIconPacks().some((p) => p.id === 'simple-icons-infra')).toBe(true);

    unregisterIconPack('simple-icons-infra');
    const hydrated = await hydrateInstalledPacks({
      serverAvailable: true,
      fetchFn: fetchMock as unknown as typeof fetch
    });
    expect(hydrated.map((p) => p.id)).toEqual(['simple-icons-infra']);
    expect(getAllIconPacks().some((p) => p.id === 'simple-icons-infra')).toBe(true);

    await uninstallPack('simple-icons-infra', {
      serverAvailable: true,
      fetchFn: fetchMock as unknown as typeof fetch
    });
    expect(getAllIconPacks().some((p) => p.id === 'simple-icons-infra')).toBe(false);

    expect(requests).toEqual([
      {
        url: '/api/packs/simple-icons-infra/install',
        method: 'POST',
        auth: 'Bearer secret-bearer-token'
      },
      {
        url: '/api/packs',
        method: 'GET',
        auth: 'Bearer secret-bearer-token'
      },
      {
        url: '/api/packs/simple-icons-infra',
        method: 'GET',
        auth: 'Bearer secret-bearer-token'
      },
      {
        url: '/api/packs/simple-icons-infra',
        method: 'DELETE',
        auth: 'Bearer secret-bearer-token'
      }
    ]);
  });

  it('strictly filters searchOpenIconifyIcons results to allowlisted permissive prefixes', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url.includes('/search?')) {
        expect(url).toContain('https://api.iconify.design/search?');
        expect(url).toContain('query=database');
        return createJsonResponse({
          icons: [
            'simple-icons:postgresql',
            'mdi:database',
            'fa-solid:database',
            'flaticon:server',
            'carbon:data-base',
            'devicon:redis',
            'lucide:database',
            'invalid-no-colon'
          ]
        });
      }
      if (url.includes('/simple-icons.json?icons=')) {
        return createJsonResponse({
          prefix: 'simple-icons',
          width: 24,
          height: 24,
          icons: {
            postgresql: { body: '<path d="M2 2h20v20H2z" fill="currentColor"/>' }
          }
        });
      }
      if (url.includes('/carbon.json?icons=')) {
        return createJsonResponse({
          prefix: 'carbon',
          width: 32,
          height: 32,
          icons: {
            'data-base': { body: '<circle cx="16" cy="16" r="10"/>' }
          }
        });
      }
      return createTextResponse('Not Found', 404);
    });

    const results = await searchOpenIconifyIcons(
      'database',
      'all',
      fetchMock as unknown as typeof fetch
    );

    expect(results.map((r) => r.fullId)).toEqual([
      'simple-icons:postgresql',
      'carbon:data-base',
      'devicon:redis',
      'lucide:database'
    ]);

    expect(results[0]?.fullId).toBe('simple-icons:postgresql');
    expect(results[0]?.prefix).toBe('simple-icons');
    expect(results[0]?.name).toBe('postgresql');
    expect(results[0]?.setName).toBe(OPEN_ICONIFY_SETS['simple-icons'].name);
    expect(results[0]?.license).toBe('CC0-1.0');
    expect(results[0]?.licenseUrl).toBe(OPEN_ICONIFY_SETS['simple-icons'].licenseUrl);
    // Batched JSON lookup hydrates inline sanitized SVG data URL previews.
    expect(results[0]?.previewUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(results[0]?.svgMarkup).toContain('<path');
    expect(results[1]?.license).toBe('Apache-2.0');
    expect(results[1]?.previewUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(results[2]?.license).toBe('MIT');
    expect(results[2]?.previewUrl).toBe('https://api.iconify.design/devicon/redis.svg');
    expect(results[3]?.license).toBe('ISC');
  });

  it('falls back to Iconify mirror hosts when api.iconify.design fails to fetch', async () => {
    const requestedUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.startsWith('https://api.iconify.design/')) {
        throw new TypeError('Failed to fetch');
      }
      if (url.startsWith('https://api.simplesvg.com/search?')) {
        return createJsonResponse({ icons: ['lucide:server'] });
      }
      if (url.startsWith('https://api.simplesvg.com/lucide.json?icons=server')) {
        return createJsonResponse({
          prefix: 'lucide',
          width: 24,
          height: 24,
          icons: { server: { body: '<rect x="2" y="3" width="20" height="8" rx="2"/>' } }
        });
      }
      return createTextResponse('Not Found', 404);
    });

    const results = await searchOpenIconifyIcons(
      'server',
      'lucide',
      fetchMock as unknown as typeof fetch
    );

    expect(results).toHaveLength(1);
    expect(results[0]?.fullId).toBe('lucide:server');
    expect(results[0]?.previewUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(requestedUrls.some((u) => u.startsWith('https://api.simplesvg.com/'))).toBe(true);
  });

  it('sanitizes fetched Iconify SVGs via DOMPurify in fetchIconifyIconAsCustomIcon', async () => {
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">' +
      '<script>alert("xss")</script>' +
      '<path d="M2 2h20v20H2z" onclick="steal()" fill="#336791"/>' +
      '</svg>';

    const fetchMock = vi.fn(async (input: RequestInfo | URL): Promise<Response> => {
      expect(String(input)).toBe('https://api.iconify.design/simple-icons/postgresql.svg');
      return createTextResponse(dirtySvg);
    });

    const customIcon = await fetchIconifyIconAsCustomIcon(
      {
        fullId: 'simple-icons:postgresql',
        prefix: 'simple-icons',
        name: 'postgresql',
        setName: 'Simple Icons',
        license: 'CC0-1.0',
        licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
        previewUrl: 'https://api.iconify.design/simple-icons/postgresql.svg'
      },
      fetchMock as unknown as typeof fetch
    );

    expect(customIcon.id).toBe('iconify:simple-icons:postgresql');
    expect(customIcon.name).toBe('Postgresql');
    expect(customIcon.collection).toBe('simple-icons');
    expect(customIcon.isIsometric).toBe(false);
    expect(customIcon.url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);

    const decoded = decodeURIComponent(
      customIcon.url.slice('data:image/svg+xml;charset=utf-8,'.length)
    );
    expect(decoded.toLowerCase()).not.toContain('<script');
    expect(decoded.toLowerCase()).not.toContain('onload');
    expect(decoded.toLowerCase()).not.toContain('onclick');
    expect(decoded).toContain('<path');
  });
});
