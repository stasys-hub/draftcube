import {
  type DiagramDocument,
  decodeDiagramSnapshot,
  type EncodedSnapshotResult,
  type EncodeSnapshotOptions,
  encodeDiagramSnapshot,
  extractSharePayloadFromHash
} from '@draftcube/core';
import { sanitizeSvgDataUrl } from './iconPacks';

/**
 * Sanitizes an untrusted decoded `DiagramDocument` before hydrating it into editor state:
 * - Drops any custom icon whose URL is not a safe `data:image/*` payload (blocks `javascript:`,
 *   `http(s):` tracking pixels, and `data:text/html`).
 * - Sanitizes `data:image/svg+xml` custom icons through DOMPurify.
 * - Remaps any node referencing a dropped custom icon to `'core:server'`.
 */
export const sanitizeSharedDiagram = (doc: DiagramDocument): DiagramDocument => {
  const safeCustomIcons = [];
  const droppedIconIds = new Set<string>();

  for (const icon of doc.customIcons) {
    const safeUrl = sanitizeSvgDataUrl(icon.url);
    if (safeUrl) {
      safeCustomIcons.push({ ...icon, url: safeUrl });
    } else {
      droppedIconIds.add(icon.id);
    }
  }

  return {
    ...doc,
    customIcons: safeCustomIcons,
    items:
      droppedIconIds.size > 0
        ? doc.items.map((item) =>
            droppedIconIds.has(item.icon) ? { ...item, icon: 'core:server' } : item
          )
        : doc.items
  };
};

/**
 * Builds a full shareable URL (`<origin><pathname><search>#s=v1.<base64url>`) for a diagram.
 */
export const buildShareUrl = async (
  doc: DiagramDocument,
  options: EncodeSnapshotOptions = {}
): Promise<{ url: string; encoded: EncodedSnapshotResult }> => {
  const encoded = await encodeDiagramSnapshot(doc, options);
  const baseUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}${window.location.search}`
      : '';
  return {
    url: `${baseUrl}${encoded.fragment}`,
    encoded
  };
};

/**
 * Encodes a diagram into a stateless URL snapshot link and copies it to the clipboard.
 */
export const copyShareLinkToClipboard = async (
  doc: DiagramDocument,
  options: EncodeSnapshotOptions = {}
): Promise<{ url: string; encoded: EncodedSnapshotResult }> => {
  const result = await buildShareUrl(doc, options);
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    throw new Error('Clipboard API is not available in this browser.');
  }
  await navigator.clipboard.writeText(result.url);
  return result;
};

/**
 * Decodes, validates, and sanitizes a shared snapshot from a URL hash string.
 * Returns `null` when the hash is not a Draftcube `#s=` snapshot link.
 */
export const decodeSharedSnapshotFromHash = async (
  hash: string
): Promise<DiagramDocument | null> => {
  const payload = extractSharePayloadFromHash(hash);
  if (!payload) return null;
  const decoded = await decodeDiagramSnapshot(payload);
  return sanitizeSharedDiagram(decoded);
};

/**
 * Removes a `#s=...` share snapshot fragment from the current browser URL without reloading.
 */
export const clearShareHashFromUrl = (): void => {
  if (typeof window === 'undefined') return;
  if (!extractSharePayloadFromHash(window.location.hash)) return;
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
};
