import { CORE_ICONS, type CustomIcon, getCoreIconDataUrl } from '@draftcube/core';
import DOMPurify from 'dompurify';
import type { IconCatalogEntry, IconPack } from '@/types/editor';

const SVG_DATA_URL_PREFIX = /^data:image\/svg\+xml(?:;([^,]*))?,(.*)$/i;
const RASTER_DATA_URL_PREFIX = /^data:image\/(?:png|jpeg|jpg|webp|gif)(?:;[a-z0-9=+.-]+)*,/i;
const RASTER_MAX_SIZE = 128;

const SVG_FORBIDDEN_TAGS = ['script', 'foreignObject', 'iframe', 'object', 'embed'];
const SVG_FORBIDDEN_ATTRS = [
  'onload',
  'onerror',
  'onclick',
  'ondblclick',
  'onmousedown',
  'onmouseup',
  'onmouseover',
  'onmousemove',
  'onmouseout',
  'onfocus',
  'onblur',
  'onkeydown',
  'onkeypress',
  'onkeyup',
  'onsubmit',
  'onreset',
  'onchange',
  'oninput'
];

/**
 * Extended icon pack metadata supporting license URLs, upstream source attribution,
 * no-derivatives enforcement (`CC BY-ND 4.0`), and bundled README notices.
 */
export interface RegisteredIconPack extends IconPack {
  licenseUrl?: string;
  sourceUrl?: string;
  noDerivatives?: boolean;
  readme?: string;
  description?: string;
}

/** Built-in MIT-licensed core icon pack derived from `@draftcube/core`. */
export const CORE_ICON_PACK: RegisteredIconPack = {
  id: 'core',
  name: 'Draftcube Core',
  license: 'MIT',
  licenseUrl: 'https://opensource.org/licenses/MIT',
  icons: CORE_ICONS.map((icon) => {
    const url = getCoreIconDataUrl(icon.id);
    return {
      id: icon.id,
      name: icon.name,
      packId: 'core',
      category: icon.category,
      keywords: icon.keywords,
      accentColor: icon.accentColor,
      glyph: icon.glyph,
      ...(url ? { url } : {}),
      isIsometric: true
    };
  })
};

const iconPackRegistry = new Map<string, RegisteredIconPack>([[CORE_ICON_PACK.id, CORE_ICON_PACK]]);

type IconPackListener = () => void;
const iconPackListeners = new Set<IconPackListener>();
let iconPacksVersion = 0;

const notifyIconPackListeners = (): void => {
  iconPacksVersion += 1;
  for (const listener of iconPackListeners) {
    listener();
  }
};

/**
 * Subscribes to icon pack registry changes (registrations and removals).
 * Compatible with React `useSyncExternalStore`.
 *
 * @param listener - Callback invoked whenever the registered packs change.
 * @returns Unsubscribe function.
 */
export const subscribeIconPacks = (listener: IconPackListener): (() => void) => {
  iconPackListeners.add(listener);
  return () => {
    iconPackListeners.delete(listener);
  };
};

/**
 * Returns the current monotonic version counter for the icon pack registry.
 */
export const getIconPacksVersion = (): number => {
  return iconPacksVersion;
};

/**
 * Registers or replaces an icon pack in the client catalog registry.
 *
 * @param pack - Pluggable icon pack definition.
 * @throws {Error} When `pack.id` is empty.
 */
export const registerIconPack = (pack: RegisteredIconPack): void => {
  const id = pack.id.trim();
  if (!id) {
    throw new Error('Icon pack ID must not be empty.');
  }
  iconPackRegistry.set(id, { ...pack, id });
  notifyIconPackListeners();
};

/**
 * Unregisters a previously registered icon pack by ID.
 * The built-in `'core'` pack cannot be removed.
 *
 * @param packId - Identifier of the pack to remove.
 * @returns `true` if a pack was removed, `false` otherwise.
 */
export const unregisterIconPack = (packId: string): boolean => {
  if (packId === CORE_ICON_PACK.id) {
    return false;
  }
  const removed = iconPackRegistry.delete(packId);
  if (removed) {
    notifyIconPackListeners();
  }
  return removed;
};

/**
 * Returns all currently registered icon packs in registration order.
 *
 * @returns Read-only array of registered `RegisteredIconPack` entries.
 */
export const getAllIconPacks = (): readonly RegisteredIconPack[] => {
  return Array.from(iconPackRegistry.values());
};

/**
 * Sanitizes raw SVG markup with DOMPurify, stripping scripts, event handlers,
 * `foreignObject`, embedded frames, and unsafe `javascript:` URIs.
 *
 * @param rawSvg - Untrusted SVG XML string.
 * @returns Sanitized SVG markup string (empty if everything was stripped).
 */
export const sanitizeSvgMarkup = (rawSvg: string): string => {
  const clean = DOMPurify.sanitize(rawSvg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: SVG_FORBIDDEN_TAGS,
    FORBID_ATTR: SVG_FORBIDDEN_ATTRS
  }).trim();

  // Strip any residual javascript: URIs inside SVG attributes as defense-in-depth.
  return clean.replace(
    /\s(?:href|xlink:href)\s*=\s*(?:"javascript:[^"]*"|'javascript:[^']*')/gi,
    ''
  );
};

const decodeSvgDataPayload = (params: string, payload: string): string => {
  const isBase64 = params.split(';').some((segment) => segment.trim().toLowerCase() === 'base64');

  if (isBase64) {
    const binary = atob(payload.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  try {
    return decodeURIComponent(payload);
  } catch {
    return payload;
  }
};

/**
 * Sanitizes an image or SVG `data:` URL. SVG payloads are decoded, sanitized
 * via `sanitizeSvgMarkup`, and re-encoded as clean UTF-8 SVG data URLs.
 *
 * @param dataUrl - Candidate `data:` URL.
 * @returns Sanitized `data:` URL, or `''` if the URL is invalid or unsafe.
 */
export const sanitizeSvgDataUrl = (dataUrl: string): string => {
  const trimmed = dataUrl.trim();
  const svgMatch = SVG_DATA_URL_PREFIX.exec(trimmed);
  if (svgMatch) {
    try {
      const decoded = decodeSvgDataPayload(svgMatch[1] ?? '', svgMatch[2] ?? '');
      const cleanSvg = sanitizeSvgMarkup(decoded);
      if (!cleanSvg || !/<svg[\s>]/i.test(cleanSvg)) {
        return '';
      }
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`;
    } catch {
      return '';
    }
  }

  if (RASTER_DATA_URL_PREFIX.test(trimmed)) {
    return trimmed;
  }

  return '';
};

/**
 * Returns the merged catalog of icons from all registered icon packs and
 * diagram-level `customIcons`.
 *
 * @param customIcons - Optional diagram custom icons to append.
 * @returns Deduplicated array of `IconCatalogEntry` items.
 */
export const getAllCatalogIcons = (customIcons: readonly CustomIcon[] = []): IconCatalogEntry[] => {
  const merged = new Map<string, IconCatalogEntry>();

  for (const pack of iconPackRegistry.values()) {
    for (const icon of pack.icons) {
      merged.set(icon.id, icon);
    }
  }

  for (const custom of customIcons) {
    const safeUrl = sanitizeSvgDataUrl(custom.url);
    const packId = custom.collection || 'custom';
    merged.set(custom.id, {
      id: custom.id,
      name: custom.name,
      packId,
      category: packId,
      keywords: [custom.id, custom.name, packId],
      accentColor: '#64748b',
      ...(safeUrl ? { url: safeUrl } : {}),
      isIsometric: custom.isIsometric
    });
  }

  return Array.from(merged.values());
};

/**
 * Case-insensitive search across all catalog icons (ID, name, category, and keywords).
 *
 * @param query - Optional free-text search query.
 * @param customIcons - Optional diagram custom icons to include.
 * @returns Matching `IconCatalogEntry` items.
 */
export const searchCatalogIcons = (
  query?: string,
  customIcons: readonly CustomIcon[] = []
): IconCatalogEntry[] => {
  const allIcons = getAllCatalogIcons(customIcons);
  const normalized = query?.trim().toLowerCase() ?? '';
  if (!normalized) {
    return allIcons;
  }

  return allIcons.filter((icon) => {
    return (
      icon.id.toLowerCase().includes(normalized) ||
      icon.name.toLowerCase().includes(normalized) ||
      icon.category.toLowerCase().includes(normalized) ||
      icon.keywords.some((kw) => kw.toLowerCase().includes(normalized))
    );
  });
};

const readFileAsText = async (file: File): Promise<string> => {
  if (typeof file.text === 'function') {
    return file.text();
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('Failed to read file text.'));
    reader.readAsText(file);
  });
};

const readFileAsDataUrl = async (file: File): Promise<string> => {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read file as data URL.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read icon file.'));
    reader.readAsDataURL(file);
  });
};

const scaleRasterTo128Png = async (dataUrl: string): Promise<string> => {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return dataUrl;
  }

  const canvas = document.createElement('canvas');
  canvas.width = RASTER_MAX_SIZE;
  canvas.height = RASTER_MAX_SIZE;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) {
    // jsdom and headless environments without node-canvas return null for 2d context.
    return dataUrl;
  }

  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const srcWidth = img.naturalWidth || img.width || RASTER_MAX_SIZE;
      const srcHeight = img.naturalHeight || img.height || RASTER_MAX_SIZE;
      const scale = Math.min(RASTER_MAX_SIZE / srcWidth, RASTER_MAX_SIZE / srcHeight);
      const drawWidth = Math.max(1, Math.round(srcWidth * scale));
      const drawHeight = Math.max(1, Math.round(srcHeight * scale));
      const offsetX = Math.floor((RASTER_MAX_SIZE - drawWidth) / 2);
      const offsetY = Math.floor((RASTER_MAX_SIZE - drawHeight) / 2);

      ctx.clearRect(0, 0, RASTER_MAX_SIZE, RASTER_MAX_SIZE);
      ctx.drawImage(img, offsetX, offsetY, drawWidth, drawHeight);
      try {
        const pngUrl = canvas.toDataURL('image/png');
        resolve(pngUrl.startsWith('data:image/png') ? pngUrl : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
};

const buildCustomIconMeta = (fileName: string): { id: string; name: string } => {
  const baseName = fileName.replace(/\.[^.]+$/, '').trim() || 'Custom Icon';
  const slug =
    baseName
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'icon';
  const suffix = Math.random().toString(36).slice(2, 7);
  return {
    id: `custom:${slug}-${suffix}`,
    name: baseName
  };
};

/**
 * Imports a user-selected SVG or raster image file (PNG/JPEG/WebP) as a
 * sanitized `CustomIcon` ready to persist inside `DiagramDocument.customIcons`.
 *
 * @param file - Browser `File` uploaded by the user.
 * @returns Validated and sanitized `CustomIcon`.
 * @throws {Error} When the file type is unsupported or contains invalid SVG markup.
 */
export const importCustomIconFile = async (file: File): Promise<CustomIcon> => {
  const mime = file.type.toLowerCase();
  const lowerName = file.name.toLowerCase();
  const { id, name } = buildCustomIconMeta(file.name);

  if (mime === 'image/svg+xml' || lowerName.endsWith('.svg')) {
    const rawSvg = await readFileAsText(file);
    const cleanSvg = sanitizeSvgMarkup(rawSvg);
    if (!cleanSvg || !/<svg[\s>]/i.test(cleanSvg)) {
      throw new Error('Uploaded file does not contain valid SVG markup.');
    }
    return {
      id,
      name,
      url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(cleanSvg)}`,
      isIsometric: true,
      collection: 'custom'
    };
  }

  const isRaster =
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/webp' ||
    /\.(png|jpe?g|webp)$/i.test(lowerName);

  if (isRaster) {
    const rawDataUrl = await readFileAsDataUrl(file);
    const scaledUrl = await scaleRasterTo128Png(rawDataUrl);
    return {
      id,
      name,
      url: scaledUrl,
      isIsometric: true,
      collection: 'custom'
    };
  }

  throw new Error(`Unsupported icon file format "${file.type || file.name}".`);
};
