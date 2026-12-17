import {
  type Coords,
  type CustomIcon,
  DEFAULT_TILE_SIZE,
  getCoreIcon,
  isoToScreen
} from '@draftcube/core';
import { getAllCatalogIcons } from '@/services/iconPacks';
import type { EditorTool } from '@/types/editor';
import { formatSvgPoints, getIsoDiamondPoints } from './canvasMath';
import { computeNodeVisualMetrics, NodeIconVisual } from './NodeIconVisual';

export interface PlacementGhostProps {
  /** Active editor tool driving hover placement previews. */
  tool: EditorTool;
  /** Hovered isometric tile when a placement tool (`node`, `zone`, `text`) is active. */
  hoverTile: Coords | null;
  /** Whether `hoverTile` is currently occupied by an existing node. */
  isHoverTileOccupied: boolean;
  /** Snapped free tile previewed during sidebar icon drag-and-drop. */
  dragDropTile: Coords | null;
  /** Raw tile directly under the pointer during sidebar drag-and-drop (differs if snapped). */
  rawDragTile?: Coords | null;
  /** Active icon ID selected for the `node` placement tool. */
  activeIconId: string;
  /** Icon ID currently being dragged from the sidebar, if known. */
  draggingIconId: string | null;
  /** Document custom icons used to resolve icon visuals for ghost previews. */
  customIcons: readonly CustomIcon[];
  /** Suppresses hover preview while actively drawing a zone rectangle. */
  hasZoneDraft: boolean;
  /** Full horizontal width of one isometric tile in world pixels. */
  tileSize?: number;
  /** Whether flat 2D icons render projected onto an isometric plinth. */
  projectFlatIcons?: boolean;
}

/**
 * Renders translucent, lifted ghost previews under the cursor during placement (`node`, `text`,
 * `zone` tools) and sidebar icon drag-and-drop, including collision warnings and snap cues.
 */
export function PlacementGhost({
  tool,
  hoverTile,
  isHoverTileOccupied,
  dragDropTile,
  rawDragTile = null,
  activeIconId,
  draggingIconId,
  customIcons,
  hasZoneDraft,
  tileSize = DEFAULT_TILE_SIZE,
  projectFlatIcons = true
}: PlacementGhostProps) {
  const resolveIconDetails = (iconId: string) => {
    const coreIcon = getCoreIcon(iconId);
    const customIcon = coreIcon ? undefined : customIcons.find((icon) => icon.id === iconId);
    const catalogIcon = coreIcon
      ? undefined
      : getAllCatalogIcons(customIcons).find((entry) => entry.id === iconId);
    const label = coreIcon?.name ?? customIcon?.name ?? catalogIcon?.name ?? 'Node';
    const metrics = computeNodeVisualMetrics(
      iconId,
      customIcon,
      catalogIcon,
      tileSize,
      projectFlatIcons
    );
    return { coreIcon, customIcon, catalogIcon, label, metrics };
  };

  const renderNodeGhost = (
    tile: Coords,
    iconId: string,
    mode: 'node' | 'drag',
    occupied: boolean
  ) => {
    const center = isoToScreen(tile, tileSize);
    const diamondPoints = formatSvgPoints(getIsoDiamondPoints(tile, tile, tileSize));
    const { customIcon, catalogIcon, label, metrics } = resolveIconDetails(iconId);
    const tint = occupied ? '#ef4444' : mode === 'drag' ? 'var(--accent)' : metrics.accentColor;
    const pillWidth = Math.max(46, label.length * 6.9 + 16);
    const labelY = metrics.labelAnchorHalfH + 15;

    const didSnapAway =
      mode === 'drag' &&
      rawDragTile !== null &&
      (rawDragTile.x !== tile.x || rawDragTile.y !== tile.y);
    const rawOriginPoints = didSnapAway
      ? formatSvgPoints(getIsoDiamondPoints(rawDragTile, rawDragTile, tileSize))
      : null;

    return (
      <g pointerEvents="none" data-placement-ghost={mode}>
        {rawOriginPoints && (
          <polygon
            points={rawOriginPoints}
            fill="#ef4444"
            fillOpacity={0.12}
            stroke="#ef4444"
            strokeOpacity={0.55}
            strokeWidth={1.25}
            strokeDasharray="3 3"
            strokeLinejoin="round"
            data-snap-avoided-tile="true"
          />
        )}

        <polygon
          points={diamondPoints}
          fill={tint}
          fillOpacity={occupied ? 0.24 : mode === 'drag' ? 0.24 : 0.18}
          stroke={tint}
          strokeWidth={mode === 'drag' ? 2 : 1.75}
          strokeDasharray={mode === 'drag' ? '5 3' : '4 3'}
          strokeLinejoin="round"
          data-drag-ghost-tile={mode === 'drag' ? 'true' : undefined}
          data-hover-tile={mode === 'node' ? 'true' : undefined}
          data-occupied={occupied ? 'true' : undefined}
        />

        <g transform={`translate(${center.x}, ${center.y})`}>
          <g
            className={occupied ? undefined : 'draftcube-ghost-float'}
            opacity={occupied ? 0.32 : 0.68}
          >
            <NodeIconVisual
              iconId={iconId}
              label={label}
              customIcon={customIcon}
              catalogIcon={catalogIcon}
              tileSize={tileSize}
              projectFlatIcons={projectFlatIcons}
            />
            {!occupied && (
              <g opacity={0.9}>
                <rect
                  x={-pillWidth / 2}
                  y={labelY - 11}
                  width={pillWidth}
                  height={18}
                  rx={4}
                  fill="var(--surface-elevated)"
                  fillOpacity={0.9}
                  stroke={tint}
                  strokeWidth={1}
                  strokeDasharray="3 2"
                />
                <text
                  x={0}
                  y={labelY + 2}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={600}
                  fill="var(--text-primary)"
                  style={{ userSelect: 'none' }}
                >
                  {label}
                </text>
              </g>
            )}
          </g>

          {occupied && (
            <g transform="translate(0, -14)" opacity={0.92}>
              <circle r={9} fill="#ef4444" stroke="var(--surface-elevated)" strokeWidth={1.75} />
              <path
                d="M -3.5 -3.5 L 3.5 3.5 M 3.5 -3.5 L -3.5 3.5"
                stroke="#ffffff"
                strokeWidth={1.8}
                strokeLinecap="round"
              />
            </g>
          )}
        </g>
      </g>
    );
  };

  const renderTextGhost = (tile: Coords) => {
    const center = isoToScreen(tile, tileSize);
    const diamondPoints = formatSvgPoints(getIsoDiamondPoints(tile, tile, tileSize));
    const boxWidth = 54;
    const boxHeight = 32;

    return (
      <g pointerEvents="none" data-placement-ghost="text">
        <polygon
          points={diamondPoints}
          fill="var(--accent)"
          fillOpacity={0.16}
          stroke="var(--accent)"
          strokeWidth={1.75}
          strokeDasharray="4 3"
          strokeLinejoin="round"
          data-hover-tile="true"
        />
        <g transform={`translate(${center.x}, ${center.y})`}>
          <g className="draftcube-ghost-float" opacity={0.72}>
            <rect
              x={-boxWidth / 2}
              y={-boxHeight / 2}
              width={boxWidth}
              height={boxHeight}
              rx={6}
              fill="var(--surface-elevated)"
              fillOpacity={0.92}
              stroke="var(--accent)"
              strokeWidth={1.4}
              strokeDasharray="4 2"
            />
            <text
              x={0}
              y={5.5}
              textAnchor="middle"
              fontSize={15}
              fontWeight={600}
              fill="var(--text-primary)"
              style={{ userSelect: 'none' }}
            >
              Text
            </text>
          </g>
        </g>
      </g>
    );
  };

  const renderZoneHoverGhost = (tile: Coords) => {
    const [top, right, bottom, left] = getIsoDiamondPoints(tile, tile, tileSize);
    const labeledCorners = [
      { id: 'top', point: top },
      { id: 'right', point: right },
      { id: 'bottom', point: bottom },
      { id: 'left', point: left }
    ] as const;

    return (
      <g pointerEvents="none" data-placement-ghost="zone">
        <polygon
          points={formatSvgPoints([top, right, bottom, left])}
          fill="var(--accent)"
          fillOpacity={0.16}
          stroke="var(--accent)"
          strokeWidth={1.75}
          strokeDasharray="4 3"
          strokeLinejoin="round"
          data-hover-tile="true"
        />
        {labeledCorners.map(({ id, point }) => (
          <circle
            key={id}
            cx={point.x}
            cy={point.y}
            r={3.2}
            fill="var(--surface-elevated)"
            stroke="var(--accent)"
            strokeWidth={1.5}
          />
        ))}
      </g>
    );
  };

  return (
    <>
      {dragDropTile && renderNodeGhost(dragDropTile, draggingIconId ?? activeIconId, 'drag', false)}

      {!dragDropTile &&
        hoverTile &&
        !hasZoneDraft &&
        tool === 'node' &&
        renderNodeGhost(hoverTile, activeIconId, 'node', isHoverTileOccupied)}

      {!dragDropTile && hoverTile && !hasZoneDraft && tool === 'text' && renderTextGhost(hoverTile)}

      {!dragDropTile &&
        hoverTile &&
        !hasZoneDraft &&
        tool === 'zone' &&
        renderZoneHoverGhost(hoverTile)}
    </>
  );
}
