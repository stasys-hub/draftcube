import type { CustomIcon } from '@draftcube/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CORE_ICON_PACK,
  getAllCatalogIcons,
  getAllIconPacks,
  getIconPacksVersion,
  importCustomIconFile,
  registerIconPack,
  sanitizeSvgDataUrl,
  sanitizeSvgMarkup,
  searchCatalogIcons,
  subscribeIconPacks,
  unregisterIconPack
} from '@/services/iconPacks';

describe('iconPacks service', () => {
  const registeredPacks: string[] = [];

  afterEach(() => {
    for (const packId of registeredPacks.splice(0)) {
      unregisterIconPack(packId);
    }
  });

  it('exposes CORE_ICON_PACK and protects it from unregistration', () => {
    const packs = getAllIconPacks();
    expect(packs.some((p) => p.id === CORE_ICON_PACK.id)).toBe(true);
    expect(unregisterIconPack('core')).toBe(false);
    expect(getAllIconPacks().some((p) => p.id === 'core')).toBe(true);
  });

  it('registers and unregisters custom icon packs and merges diagram customIcons', () => {
    registerIconPack({
      id: 'cloud-extra',
      name: 'Cloud Extra',
      license: 'MIT',
      icons: [
        {
          id: 'cloud-extra:lambda',
          name: 'Edge Lambda',
          packId: 'cloud-extra',
          category: 'serverless',
          keywords: ['edge', 'compute', 'wasm'],
          accentColor: '#f97316',
          glyph: 'LMB',
          isIsometric: true
        }
      ]
    });
    registeredPacks.push('cloud-extra');

    const customIcons: CustomIcon[] = [
      {
        id: 'custom:logo',
        name: 'Company Mesh',
        url: 'data:image/png;base64,iVBORw0KGgo=',
        isIsometric: true,
        collection: 'branding'
      }
    ];

    const catalog = getAllCatalogIcons(customIcons);
    expect(catalog.some((i) => i.id === 'core:server')).toBe(true);
    expect(catalog.some((i) => i.id === 'cloud-extra:lambda')).toBe(true);
    expect(catalog.some((i) => i.id === 'custom:logo')).toBe(true);

    expect(searchCatalogIcons('WASM', customIcons).map((i) => i.id)).toEqual([
      'cloud-extra:lambda'
    ]);
    expect(searchCatalogIcons('branding', customIcons).map((i) => i.id)).toEqual(['custom:logo']);
    expect(searchCatalogIcons('postgres').map((i) => i.id)).toEqual(['core:database']);

    expect(unregisterIconPack('cloud-extra')).toBe(true);
    expect(getAllCatalogIcons().some((i) => i.id === 'cloud-extra:lambda')).toBe(false);
  });

  it('strips script, onload, javascript:, iframe, and foreignObject XSS payloads from SVG markup', () => {
    const dirtySvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">' +
      '<script>alert("xss")</script>' +
      '<foreignObject width="20" height="20"><div>html</div></foreignObject>' +
      '<iframe src="https://evil.example"></iframe>' +
      '<a href="javascript:alert(2)"><rect width="10" height="10" onclick="alert(3)" fill="#3b82f6" /></a>' +
      '<circle cx="12" cy="12" r="5" fill="#10b981" />' +
      '</svg>';

    const clean = sanitizeSvgMarkup(dirtySvg);
    expect(clean).toContain('<svg');
    expect(clean).toContain('<circle');
    expect(clean).toContain('<rect');
    expect(clean.toLowerCase()).not.toContain('<script');
    expect(clean.toLowerCase()).not.toContain('onload');
    expect(clean.toLowerCase()).not.toContain('onclick');
    expect(clean.toLowerCase()).not.toContain('javascript:');
    expect(clean.toLowerCase()).not.toContain('foreignobject');
    expect(clean.toLowerCase()).not.toContain('<iframe');
  });

  it('sanitizes SVG data URLs and rejects unsafe schemes', () => {
    const rawSvg =
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="8" height="8"/></svg>';
    const base64Url = `data:image/svg+xml;base64,${btoa(rawSvg)}`;

    const sanitized = sanitizeSvgDataUrl(base64Url);
    expect(sanitized.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(sanitized.slice('data:image/svg+xml;charset=utf-8,'.length));
    expect(decoded.toLowerCase()).not.toContain('<script');
    expect(decoded).toContain('<rect');

    expect(sanitizeSvgDataUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeSvgDataUrl('data:text/html,<script>alert(1)</script>')).toBe('');
  });

  it('imports SVG files with DOMPurify sanitization and falls back cleanly for raster files in jsdom', async () => {
    const svgContent =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" onload="alert(1)"><script>evil()</script><rect width="32" height="32" fill="#2563eb"/></svg>';
    const svgFile = new File([svgContent], 'My Router.svg', { type: 'image/svg+xml' });

    const importedSvg = await importCustomIconFile(svgFile);
    expect(importedSvg.id).toMatch(/^custom:my-router-/);
    expect(importedSvg.name).toBe('My Router');
    expect(importedSvg.url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(
      importedSvg.url.slice('data:image/svg+xml;charset=utf-8,'.length)
    );
    expect(decoded.toLowerCase()).not.toContain('<script');
    expect(decoded.toLowerCase()).not.toContain('onload');
    expect(decoded).toContain('<rect');

    const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const pngFile = new File([pngBytes], 'badge.png', { type: 'image/png' });
    const importedPng = await importCustomIconFile(pngFile);
    expect(importedPng.name).toBe('badge');
    expect(importedPng.url.startsWith('data:image/png')).toBe(true);
  });

  it('notifies subscribers and increments version on pack register and unregister', () => {
    const initialVersion = getIconPacksVersion();
    const listener = vi.fn();
    const unsubscribe = subscribeIconPacks(listener);

    registerIconPack({
      id: 'sub-test-pack',
      name: 'Sub Test',
      license: 'MIT',
      licenseUrl: 'https://opensource.org/licenses/MIT',
      icons: []
    });
    registeredPacks.push('sub-test-pack');

    expect(listener).toHaveBeenCalledTimes(1);
    expect(getIconPacksVersion()).toBe(initialVersion + 1);

    // Core pack unregistration should not notify.
    expect(unregisterIconPack('core')).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    expect(unregisterIconPack('sub-test-pack')).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getIconPacksVersion()).toBe(initialVersion + 2);

    unsubscribe();
    registerIconPack({
      id: 'sub-test-pack-2',
      name: 'Sub Test 2',
      license: 'MIT',
      icons: []
    });
    registeredPacks.push('sub-test-pack-2');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
