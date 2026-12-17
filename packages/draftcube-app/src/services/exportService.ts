import { type DiagramDocument, exportDiagramToSvg, type SvgExportOptions } from '@draftcube/core';

const DEFAULT_PNG_WIDTH = 800;
const DEFAULT_PNG_HEIGHT = 600;
const DEFAULT_PNG_SCALE = 2;

/**
 * Combined SVG and raster export options.
 */
export type ExportOptions = SvgExportOptions & {
  /** High-DPI raster scale factor for PNG rendering (default `2`, clamped to `<= 4`). */
  scale?: number;
};

const toSvgOptions = (options?: ExportOptions): SvgExportOptions => {
  if (!options) return {};
  const { scale: _scale, ...svgOptions } = options;
  return svgOptions;
};

/**
 * Converts an arbitrary diagram title into a filesystem-safe lowercase filename slug.
 *
 * @param title - Human-readable diagram title.
 * @returns Sanitized filename stem (defaults to `'diagram'` when empty).
 */
export const sanitizeFilename = (title: string): string => {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);

  return slug || 'diagram';
};

/**
 * Triggers a browser file download for an arbitrary `Blob` using a temporary
 * Object URL and synthetic anchor click.
 *
 * @param blob - Binary or text blob payload to download.
 * @param filename - Suggested filename shown to the user.
 */
export const downloadBlob = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
};

const parseSvgDimensions = (svgMarkup: string): { width: number; height: number } => {
  const viewBoxMatch = /viewBox\s*=\s*"([^"]+)"/i.exec(svgMarkup);
  if (viewBoxMatch?.[1]) {
    const parts = viewBoxMatch[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    const width = parts[2];
    const height = parts[3];
    if (
      width !== undefined &&
      height !== undefined &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width > 0 &&
      height > 0
    ) {
      return { width, height };
    }
  }

  const widthMatch = /\bwidth\s*=\s*"([0-9.]+)"/i.exec(svgMarkup);
  const heightMatch = /\bheight\s*=\s*"([0-9.]+)"/i.exec(svgMarkup);
  const width = widthMatch?.[1] ? Number(widthMatch[1]) : NaN;
  const height = heightMatch?.[1] ? Number(heightMatch[1]) : NaN;

  if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
    return { width, height };
  }

  return { width: DEFAULT_PNG_WIDTH, height: DEFAULT_PNG_HEIGHT };
};

/**
 * Renders the diagram to deterministic vector SVG via `@draftcube/core` and
 * downloads `<slug>.svg`.
 *
 * @param diagram - Source diagram document.
 * @param options - Optional SVG rendering settings.
 */
export const exportDiagramSvgFile = (diagram: DiagramDocument, options?: ExportOptions): void => {
  const svgMarkup = exportDiagramToSvg(diagram, toSvgOptions(options));
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  downloadBlob(blob, `${sanitizeFilename(diagram.title)}.svg`);
};

/**
 * Rasterizes the vector SVG via an offscreen `<canvas>` at high DPI (default `2x`)
 * and returns the resulting PNG `Blob`.
 *
 * @param diagram - Source diagram document.
 * @param options - Optional SVG rendering options plus raster `scale` factor.
 * @returns Encoded `image/png` `Blob`.
 * @throws {Error} When Canvas 2D rendering or SVG rasterization fails.
 */
export const renderDiagramPngBlob = async (
  diagram: DiagramDocument,
  options?: ExportOptions
): Promise<Blob> => {
  const { scale: rawScale, ...svgOptions } = options ?? {};
  const scale =
    typeof rawScale === 'number' && Number.isFinite(rawScale) && rawScale > 0
      ? Math.min(4, rawScale)
      : DEFAULT_PNG_SCALE;

  const svgMarkup = exportDiagramToSvg(diagram, svgOptions);
  const { width, height } = parseSvgDimensions(svgMarkup);

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable for PNG export.');
  }

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to load rendered SVG for PNG export.'));
      image.src = svgUrl;
    });

    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error('Failed to encode PNG blob from canvas.'));
      }
    }, 'image/png');
  });
};

/**
 * Rasterizes the vector SVG via an offscreen `<canvas>` at high DPI (default `2x`)
 * and downloads `<slug>.png`.
 *
 * @param diagram - Source diagram document.
 * @param options - Optional SVG rendering options plus raster `scale` factor.
 * @throws {Error} When Canvas 2D rendering or SVG rasterization fails.
 */
export const exportDiagramPngFile = async (
  diagram: DiagramDocument,
  options?: ExportOptions
): Promise<void> => {
  const pngBlob = await renderDiagramPngBlob(diagram, options);
  downloadBlob(pngBlob, `${sanitizeFilename(diagram.title)}.png`);
};

/**
 * Renders the diagram to vector SVG markup and copies it to the system clipboard
 * as plain text.
 *
 * @param diagram - Source diagram document.
 * @param options - Optional SVG rendering settings.
 * @returns The generated SVG markup string.
 * @throws {Error} When `navigator.clipboard.writeText` is unavailable in the browser context.
 */
export const copyDiagramSvgToClipboard = async (
  diagram: DiagramDocument,
  options?: ExportOptions
): Promise<string> => {
  if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') {
    throw new Error(
      'Clipboard text access is unavailable in this browser context. Try exporting as an SVG file instead.'
    );
  }

  const svgMarkup = exportDiagramToSvg(diagram, toSvgOptions(options));
  await navigator.clipboard.writeText(svgMarkup);
  return svgMarkup;
};

/**
 * Rasterizes the diagram to a high-DPI (default `2x`) PNG image and writes it
 * to the system clipboard via `ClipboardItem`.
 *
 * @param diagram - Source diagram document.
 * @param options - Optional SVG rendering options plus raster `scale` factor.
 * @throws {Error} When `navigator.clipboard.write` or `ClipboardItem` is unavailable,
 *   or when PNG rasterization fails.
 */
export const copyDiagramPngToClipboard = async (
  diagram: DiagramDocument,
  options?: ExportOptions
): Promise<void> => {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.clipboard?.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    throw new Error(
      'Clipboard image export is unavailable in this browser context. Try downloading a PNG file instead.'
    );
  }

  const pngBlob = await renderDiagramPngBlob(diagram, options);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
};

/**
 * Downloads the formatted Draftcube v2 diagram JSON file (`<slug>.json`).
 *
 * @param document - Source diagram document.
 */
export const exportDiagramJsonFile = (document: DiagramDocument): void => {
  const formatted = JSON.stringify(document, null, 2);
  const blob = new Blob([formatted], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `${sanitizeFilename(document.title)}.json`);
};
