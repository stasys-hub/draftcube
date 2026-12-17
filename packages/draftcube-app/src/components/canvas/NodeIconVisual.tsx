import {
  type CustomIcon,
  DEFAULT_TILE_SIZE,
  getCoreIcon,
  getCoreIconDataUrl,
  resolveEffectiveIconScale
} from '@draftcube/core';
import type { IconCatalogEntry } from '@/types/editor';
import { formatSvgPoints, shadeHexColor } from './canvasMath';

export interface NodeIconVisualProps {
  /** Icon identifier (e.g. `core:server` or custom/pack icon ID). */
  iconId: string;
  /** Fallback node label used to derive a 3-letter glyph when no SVG/image is available. */
  label: string;
  /** Custom icon already stored on the diagram document, if present. */
  customIcon?: CustomIcon | undefined;
  /** Catalog icon metadata (used for pack icons not yet embedded into the document). */
  catalogIcon?: IconCatalogEntry | undefined;
  /** Optional per-node icon scale multiplier (`ViewNode.iconScale`). */
  nodeIconScale?: number | undefined;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** When true (default), flat 2D icons (`isIsometric: false`) render on an isometric plinth. */
  projectFlatIcons?: boolean;
}

export interface NodeVisualMetrics {
  /** Half-width of the active isometric block or plinth footprint. */
  activeHalfW: number;
  /** Half-height of the active isometric block or plinth footprint. */
  activeHalfH: number;
  /** Vertical half-extent used to anchor labels cleanly below scaled icons. */
  labelAnchorHalfH: number;
  /** Combined effective scale factor clamped to `[MIN_ICON_SCALE, MAX_ICON_SCALE]`. */
  effectiveScale: number;
  /** Accent hex color for rings, fallback blocks, and ghost highlights. */
  accentColor: string;
  /** Whether the icon renders as a flat 2D logo projected onto a 2.5D plinth. */
  isFlatCustomIcon: boolean;
}

const DEFAULT_NODE_ACCENT = '#64748b';
const SAFE_ICON_URL_REGEX =
  /^(?:data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml)(?:;[a-z0-9=+.-]+)*,|https?:\/\/|\/)/i;

const deriveFallbackGlyph = (name: string): string => {
  const cleaned = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return cleaned.slice(0, 3) || 'ICO';
};

/**
 * Computes geometry metrics, effective scale, and accent styling for a node icon so callers
 * (such as `NodeLayer` label positioning and `PlacementGhost`) stay aligned with `NodeIconVisual`
 * and `exportDiagramToSvg`.
 *
 * @param iconId - Icon identifier (`core:*`, custom, or pack ID).
 * @param customIcon - Optional matching `CustomIcon` from the diagram document.
 * @param catalogIcon - Optional matching `IconCatalogEntry` from the active catalog.
 * @param tileSize - Full horizontal tile width in world pixels.
 * @param projectFlatIcons - Whether flat 2D icons are projected onto a 2.5D isometric plinth.
 * @param nodeIconScale - Optional per-node icon scale multiplier (`ViewNode.iconScale`).
 * @returns Footprint half-extents, label anchor half-height, effective scale, accent color, and flat-projection flag.
 */
export const computeNodeVisualMetrics = (
  iconId: string,
  customIcon: CustomIcon | undefined,
  catalogIcon: IconCatalogEntry | undefined,
  tileSize: number = DEFAULT_TILE_SIZE,
  projectFlatIcons = true,
  nodeIconScale?: number
): NodeVisualMetrics => {
  const coreIcon = getCoreIcon(iconId);
  const resolvedUrl = coreIcon ? undefined : (customIcon?.url ?? catalogIcon?.url)?.trim();
  const hasValidCustomImage = Boolean(resolvedUrl && SAFE_ICON_URL_REGEX.test(resolvedUrl));
  const resolvedIsIsometric = customIcon?.isIsometric ?? catalogIcon?.isIsometric;
  const isFlatCustomIcon = projectFlatIcons && hasValidCustomImage && resolvedIsIsometric === false;

  const effectiveScale = resolveEffectiveIconScale(customIcon?.scale, nodeIconScale);
  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const baseHalfW = isFlatCustomIcon ? halfW * 0.72 : halfW * 0.62;
  const baseHalfH = isFlatCustomIcon ? halfH * 0.72 : halfH * 0.62;
  const activeHalfW = baseHalfW * effectiveScale;
  const activeHalfH = baseHalfH * effectiveScale;
  const labelAnchorHalfH = Math.max(baseHalfH * 0.85, activeHalfH);
  const accentColor = coreIcon?.accentColor ?? catalogIcon?.accentColor ?? DEFAULT_NODE_ACCENT;

  return {
    activeHalfW,
    activeHalfH,
    labelAnchorHalfH,
    effectiveScale,
    accentColor,
    isFlatCustomIcon
  };
};

/**
 * Renders the visual body of an isometric node centered at local `(0, 0)`.
 * Shared by live canvas nodes (`NodeLayer`) and translucent placement ghosts (`PlacementGhost`)
 * so previews always match the placed artwork 1:1.
 */
export function NodeIconVisual({
  iconId,
  label,
  customIcon,
  catalogIcon,
  nodeIconScale,
  tileSize = DEFAULT_TILE_SIZE,
  projectFlatIcons = true
}: NodeIconVisualProps) {
  const coreIcon = getCoreIcon(iconId);
  const coreIconUrl = coreIcon ? getCoreIconDataUrl(coreIcon.id) : undefined;
  const resolvedUrl = coreIcon ? undefined : (customIcon?.url ?? catalogIcon?.url)?.trim();
  const hasValidCustomImage = Boolean(resolvedUrl && SAFE_ICON_URL_REGEX.test(resolvedUrl));
  const resolvedIsIsometric = customIcon?.isIsometric ?? catalogIcon?.isIsometric;
  const isFlatCustomIcon = projectFlatIcons && hasValidCustomImage && resolvedIsIsometric === false;

  const iconScale = resolveEffectiveIconScale(customIcon?.scale, nodeIconScale);
  const accentColor = coreIcon?.accentColor ?? catalogIcon?.accentColor ?? DEFAULT_NODE_ACCENT;
  const topFill = accentColor;
  const leftFill = shadeHexColor(accentColor, 0.82);
  const rightFill = shadeHexColor(accentColor, 0.64);
  const strokeColor = shadeHexColor(accentColor, 0.45);

  const halfW = tileSize / 2;
  const halfH = tileSize / 4;
  const blockHalfW = halfW * 0.62 * iconScale;
  const blockHalfH = halfH * 0.62 * iconScale;
  const tileHalfW = halfW * 0.72 * iconScale;
  const tileHalfH = halfH * 0.72 * iconScale;
  const extrudeH = tileSize * 0.34 * iconScale;
  const plinthH = tileSize * 0.14 * iconScale;

  const activeHalfW = isFlatCustomIcon ? tileHalfW : blockHalfW;
  const activeHalfH = isFlatCustomIcon ? tileHalfH : blockHalfH;
  const bRight = { x: activeHalfW, y: 0 };
  const bBottom = { x: 0, y: activeHalfH };
  const bLeft = { x: -activeHalfW, y: 0 };

  const height = isFlatCustomIcon ? plinthH : extrudeH;
  const tTop = { x: 0, y: -activeHalfH - height };
  const tRight = { x: activeHalfW, y: -height };
  const tBottom = { x: 0, y: activeHalfH - height };
  const tLeft = { x: -activeHalfW, y: -height };

  const leftFace = formatSvgPoints([tLeft, tBottom, bBottom, bLeft]);
  const rightFace = formatSvgPoints([tBottom, tRight, bRight, bBottom]);
  const topFace = formatSvgPoints([tTop, tRight, tBottom, tLeft]);

  const shadowPoints = formatSvgPoints([
    { x: 0, y: -blockHalfH * 0.92 + 3 },
    { x: blockHalfW * 0.92, y: 3 },
    { x: 0, y: blockHalfH * 0.92 + 3 },
    { x: -blockHalfW * 0.92, y: 3 }
  ]);

  const glyph =
    coreIcon?.glyph ?? catalogIcon?.glyph ?? deriveFallbackGlyph(customIcon?.name ?? label);
  const coreIsoSize = tileSize * 0.86 * iconScale;
  const customIsoSize = tileSize * 0.74 * iconScale;
  const flatBadgeSize = tileHalfW * 1.24;

  if (coreIcon && coreIconUrl) {
    return (
      <image
        href={coreIconUrl}
        x={-coreIsoSize / 2}
        y={-coreIsoSize * 0.72}
        width={coreIsoSize}
        height={coreIsoSize}
        preserveAspectRatio="xMidYMid meet"
      />
    );
  }

  if (hasValidCustomImage && resolvedUrl) {
    if (isFlatCustomIcon) {
      return (
        <>
          <polygon
            points={leftFace}
            fill="#cbd5e1"
            stroke="#64748b"
            strokeWidth={1.1}
            strokeLinejoin="round"
          />
          <polygon
            points={rightFace}
            fill="#94a3b8"
            stroke="#64748b"
            strokeWidth={1.1}
            strokeLinejoin="round"
          />
          <polygon
            points={topFace}
            fill="#f8fafc"
            stroke="#64748b"
            strokeWidth={1.1}
            strokeLinejoin="round"
          />
          <g transform={`translate(0, ${-plinthH}) matrix(0.5, 0.25, -0.5, 0.25, 0, 0)`}>
            <image
              href={resolvedUrl}
              x={-flatBadgeSize / 2}
              y={-flatBadgeSize / 2}
              width={flatBadgeSize}
              height={flatBadgeSize}
              preserveAspectRatio="xMidYMid meet"
            />
          </g>
        </>
      );
    }

    return (
      <>
        <polygon points={shadowPoints} fill="#0f172a" fillOpacity={0.14} pointerEvents="none" />
        <image
          href={resolvedUrl}
          x={-customIsoSize / 2}
          y={-customIsoSize * 0.72}
          width={customIsoSize}
          height={customIsoSize}
          preserveAspectRatio="xMidYMid meet"
        />
      </>
    );
  }

  return (
    <>
      <polygon
        points={leftFace}
        fill={leftFill}
        stroke={strokeColor}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <polygon
        points={rightFace}
        fill={rightFill}
        stroke={strokeColor}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <polygon
        points={topFace}
        fill={topFill}
        stroke={strokeColor}
        strokeWidth={1.2}
        strokeLinejoin="round"
      />
      <text
        x={0}
        y={-extrudeH + 3.5}
        textAnchor="middle"
        fontSize={Math.max(8, tileSize * 0.11 * iconScale)}
        fontWeight={700}
        letterSpacing="0.04em"
        fill="#ffffff"
        pointerEvents="none"
        style={{ userSelect: 'none' }}
      >
        {glyph}
      </text>
    </>
  );
}
