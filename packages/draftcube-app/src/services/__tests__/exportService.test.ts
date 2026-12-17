import { createEmptyDiagram } from '@draftcube/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  copyDiagramPngToClipboard,
  copyDiagramSvgToClipboard,
  downloadBlob,
  exportDiagramJsonFile,
  exportDiagramSvgFile,
  renderDiagramPngBlob,
  sanitizeFilename
} from '@/services/exportService';

describe('exportService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sanitizes arbitrary titles into safe filename slugs', () => {
    expect(sanitizeFilename('Payment Flow (v2) / Prod!')).toBe('payment-flow-v2-prod');
    expect(sanitizeFilename('Café API — Architecture')).toBe('cafe-api-architecture');
    expect(sanitizeFilename('   ---   ')).toBe('diagram');
  });

  it('triggers download via object URL and revokes it afterwards', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    downloadBlob(new Blob(['hello'], { type: 'text/plain' }), 'sample.txt');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('exports SVG and JSON diagram files with sanitized filenames', () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    const doc = createEmptyDiagram('My Cloud VPC!', 'vpc-1');
    exportDiagramSvgFile(doc);
    exportDiagramJsonFile(doc);

    expect(createObjectURL).toHaveBeenCalledTimes(2);
    const svgBlob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const jsonBlob = createObjectURL.mock.calls[1]?.[0] as Blob;
    expect(svgBlob.type).toContain('image/svg+xml');
    expect(jsonBlob.type).toContain('application/json');
  });

  it('copies rendered SVG markup to clipboard and returns the SVG string', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    const doc = createEmptyDiagram('Clipboard SVG Architecture', 'clip-svg');
    const svg = await copyDiagramSvgToClipboard(doc, { theme: 'dark' });

    expect(svg).toContain('<svg');
    expect(svg).toContain('Clipboard SVG Architecture');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(svg);
  });

  it('throws a clear error when navigator.clipboard.writeText is unavailable', async () => {
    vi.stubGlobal('navigator', {});

    const doc = createEmptyDiagram('No Clipboard', 'no-clip');
    await expect(copyDiagramSvgToClipboard(doc)).rejects.toThrow(
      /clipboard text access is unavailable/i
    );
  });

  it('renders a 2x PNG blob and copies it to clipboard via ClipboardItem', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-svg-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });

    const mockScale = vi.fn();
    const mockDrawImage = vi.fn();
    const pngPayload = new Blob(['mock-png'], { type: 'image/png' });

    const originalCreateElement = document.createElement.bind(document);
    let createdCanvas: HTMLCanvasElement | null = null;
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      if (tagName === 'canvas') {
        const canvas = originalCreateElement('canvas');
        createdCanvas = canvas;
        vi.spyOn(canvas, 'getContext').mockReturnValue({
          scale: mockScale,
          drawImage: mockDrawImage
        } as unknown as CanvasRenderingContext2D);
        vi.spyOn(canvas, 'toBlob').mockImplementation((callback) => {
          callback(pngPayload);
        });
        return canvas;
      }
      return originalCreateElement(tagName);
    });

    class MockImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => {
          this.onload?.();
        });
      }
    }
    vi.stubGlobal('Image', MockImage);

    const clipboardItems: Array<Record<string, Blob>> = [];
    class MockClipboardItem {
      constructor(public readonly items: Record<string, Blob>) {
        clipboardItems.push(items);
      }
    }
    vi.stubGlobal('ClipboardItem', MockClipboardItem);

    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { write } });

    const doc = createEmptyDiagram('Clipboard PNG Architecture', 'clip-png');
    await copyDiagramPngToClipboard(doc);

    expect(createdCanvas).not.toBeNull();
    expect(mockScale).toHaveBeenCalledWith(2, 2);
    expect(mockDrawImage).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-svg-url');
    expect(write).toHaveBeenCalledTimes(1);
    expect(clipboardItems).toHaveLength(1);
    expect(clipboardItems[0]?.['image/png']).toBe(pngPayload);

    const directBlob = await renderDiagramPngBlob(doc, { scale: 2 });
    expect(directBlob).toBe(pngPayload);
  });

  it('throws a clear error when navigator.clipboard.write or ClipboardItem is unavailable', async () => {
    vi.stubGlobal('navigator', { clipboard: {} });
    vi.stubGlobal('ClipboardItem', undefined);

    const doc = createEmptyDiagram('No Image Clipboard', 'no-img-clip');
    await expect(copyDiagramPngToClipboard(doc)).rejects.toThrow(
      /clipboard image export is unavailable/i
    );
  });
});
