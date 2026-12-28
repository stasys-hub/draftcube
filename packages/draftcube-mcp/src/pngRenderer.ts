/** Rendered PNG output returned by {@link SvgToPngRenderer}. */
export interface PngRenderResult {
  data: Buffer;
  width: number;
  height: number;
}

/** Options passed to {@link SvgToPngRenderer}. */
export interface PngRenderOptions {
  scale: number;
  maxDimension: number;
}

/** Function that rasterizes an SVG string into a bounded PNG buffer. */
export type SvgToPngRenderer = (svg: string, options: PngRenderOptions) => Promise<PngRenderResult>;

interface SharpLikeInstance {
  resize(options: {
    width: number;
    height: number;
    fit: 'inside';
    withoutEnlargement: boolean;
  }): SharpLikeInstance;
  png(): SharpLikeInstance;
  toBuffer(options: { resolveWithObject: true }): Promise<{
    data: Buffer;
    info: { width: number; height: number };
  }>;
}

type SharpFactory = (
  input: Buffer,
  options: { density: number; limitInputPixels: number }
) => SharpLikeInstance;

const MAX_INPUT_PIXELS = 4096 * 4096;
const BASE_SVG_DPI = 72;

const isModuleNotFoundError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;
  const code = (error as NodeJS.ErrnoException).code;
  return (
    code === 'ERR_MODULE_NOT_FOUND' ||
    code === 'MODULE_NOT_FOUND' ||
    error.message.includes("Cannot find package 'sharp'") ||
    error.message.includes("Cannot find module 'sharp'") ||
    error.message.includes('Could not resolve "sharp"') ||
    error.message.includes('Failed to load url sharp')
  );
};

/**
 * Lazily imports the optional `sharp` peer dependency and rasterizes an SVG string
 * to a bounded PNG buffer. Throws an actionable error when `sharp` is not installed.
 *
 * @param svg - Standalone SVG markup produced by `@draftcube/core`.
 * @param options - Scale factor and maximum output pixel dimension.
 * @returns PNG buffer and resolved pixel dimensions.
 * @throws {Error} When `sharp` is not installed or rasterization fails.
 */
export const renderSvgToPngWithSharp: SvgToPngRenderer = async (svg, options) => {
  // Use a non-literal specifier so TypeScript builds stay zero-dependency when `sharp` is absent.
  const moduleName = 'sharp';
  let sharpFactory: SharpFactory;

  try {
    const imported = (await import(moduleName)) as { default?: SharpFactory };
    if (typeof imported.default !== 'function') {
      throw new Error('Loaded "sharp" module did not export a default factory function.');
    }
    sharpFactory = imported.default;
  } catch (error) {
    if (isModuleNotFoundError(error)) {
      throw new Error(
        'PNG export requires the optional "sharp" dependency. Install it with "npm install --no-save sharp" (or build Docker with "--build-arg ENABLE_PNG_EXPORT=true"), or use "export_svg" instead.'
      );
    }
    throw error;
  }

  const density = Math.max(36, Math.min(300, Math.round(BASE_SVG_DPI * options.scale)));
  const { data, info } = await sharpFactory(Buffer.from(svg, 'utf8'), {
    density,
    limitInputPixels: MAX_INPUT_PIXELS
  })
    .resize({
      width: options.maxDimension,
      height: options.maxDimension,
      fit: 'inside',
      withoutEnlargement: true
    })
    .png()
    .toBuffer({ resolveWithObject: true });

  return {
    data,
    width: info.width,
    height: info.height
  };
};
