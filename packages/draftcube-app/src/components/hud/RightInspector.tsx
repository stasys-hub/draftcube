import {
  type Connector,
  type ConnectorCategory,
  type ConnectorDirection,
  type ConnectorStyle,
  type Coords,
  type DiagramColor,
  type DiagramCommand,
  type DiagramView,
  getViewDepth,
  isIpv4InCidr,
  isTileInsideZone,
  isValidCidr,
  isValidIpAddress,
  MAX_ICON_SCALE,
  MIN_ICON_SCALE,
  type NodeItem,
  nextZoneNetworkBadgeEdge,
  parseIpv4Cidr,
  resolveEffectiveIconScale,
  type TextBox,
  type ViewNode,
  ZONE_NETWORK_BADGE_EDGES,
  type Zone,
  type ZoneNetwork,
  type ZoneNetworkBadgeEdge
} from '@draftcube/core';
import DOMPurify from 'dompurify';
import {
  Copy,
  Eye,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  RotateCw,
  Trash2,
  X,
  ZoomIn
} from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useState } from 'react';
import { buildConnectNodesCommand, extractConnectorRoute } from '@/components/canvas/canvasMath';
import { Badge, Button, FLOATING_SURFACE_CLASS, Input, Switch } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { CONNECTOR_CATEGORIES, getConnectorCategoryMeta } from '@/lib/networkLayers';
import { getAllCatalogIcons } from '@/services/iconPacks';
import { useEditorStore } from '@/store/editorStore';
import type { SelectionState } from '@/types/editor';

const escapeHtml = (raw: string): string =>
  raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatInlineMarkdown = (escapedLine: string): string =>
  escapedLine
    .replace(
      /`([^`]+)`/g,
      '<code class="rounded bg-black/20 px-1 py-0.5 font-mono text-[11px]">$1</code>'
    )
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noreferrer noopener" class="underline text-[var(--accent)]">$1</a>'
    );

const SAFE_TAGS = new Set(['p', 'h2', 'h3', 'h4', 'strong', 'em', 'code', 'a']);

const domNodeToReact = (node: ChildNode, key: string): React.ReactNode => {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent;
  }
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return null;
  }
  const el = node as Element;
  const tag = el.tagName.toLowerCase();
  if (!SAFE_TAGS.has(tag)) {
    return el.textContent;
  }

  const children = Array.from(el.childNodes).map((child, idx) =>
    domNodeToReact(child, `${key}-${idx}`)
  );

  if (tag === 'a') {
    const href = el.getAttribute('href') ?? '#';
    return (
      <a
        key={key}
        href={href}
        target="_blank"
        rel="noreferrer noopener"
        className="text-[var(--accent)] underline"
      >
        {children}
      </a>
    );
  }
  if (tag === 'code') {
    return (
      <code key={key} className="rounded bg-black/20 px-1 py-0.5 font-mono text-[11px]">
        {children}
      </code>
    );
  }
  if (tag === 'h2') {
    return (
      <h2 key={key} className="text-sm font-semibold">
        {children}
      </h2>
    );
  }
  if (tag === 'h3') {
    return (
      <h3 key={key} className="text-xs font-semibold">
        {children}
      </h3>
    );
  }
  if (tag === 'h4') {
    return (
      <h4 key={key} className="text-xs font-semibold">
        {children}
      </h4>
    );
  }
  if (tag === 'strong') {
    return <strong key={key}>{children}</strong>;
  }
  if (tag === 'em') {
    return <em key={key}>{children}</em>;
  }
  return <p key={key}>{children}</p>;
};

const renderSanitizedMarkdownNodes = (markdown: string): React.ReactNode => {
  if (markdown.trim().length === 0) {
    return <p className="italic text-[var(--text-muted)]">No description</p>;
  }

  const lines = markdown.split('\n');
  const htmlParts: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('### ')) {
      htmlParts.push(`<h4>${formatInlineMarkdown(escapeHtml(trimmed.slice(4)))}</h4>`);
    } else if (trimmed.startsWith('## ')) {
      htmlParts.push(`<h3>${formatInlineMarkdown(escapeHtml(trimmed.slice(3)))}</h3>`);
    } else if (trimmed.startsWith('# ')) {
      htmlParts.push(`<h2>${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</h2>`);
    } else if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
      htmlParts.push(`<p>• ${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</p>`);
    } else {
      htmlParts.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`);
    }
  }

  const sanitizedHtml = DOMPurify.sanitize(htmlParts.join(''));
  if (typeof DOMParser === 'undefined') {
    return sanitizedHtml;
  }
  const parsed = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
  return Array.from(parsed.body.childNodes).map((child, idx) => domNodeToReact(child, `md-${idx}`));
};

interface ColorSwatchesProps {
  colors: readonly DiagramColor[];
  selectedColor?: string;
  onSelect: (colorId: string) => void;
}

const ColorSwatches = ({ colors, selectedColor, onSelect }: ColorSwatchesProps) => (
  <div className="flex flex-col gap-1.5">
    <span className="text-[11px] font-medium text-[var(--text-muted)]">Color</span>
    <div className="flex flex-wrap gap-1.5">
      {colors.map((color) => {
        const active = selectedColor === color.id || selectedColor === color.value;
        return (
          <button
            key={color.id}
            type="button"
            onClick={() => onSelect(color.id)}
            aria-label={`Color ${color.id}`}
            aria-pressed={active}
            style={{ backgroundColor: color.value }}
            className={cn(
              'h-6 w-6 rounded-full border-2 transition-transform cursor-pointer',
              active
                ? 'scale-110 border-[var(--text-primary)] ring-2 ring-[var(--accent)]'
                : 'border-transparent hover:scale-105'
            )}
          />
        );
      })}
    </div>
  </div>
);

interface LinkedViewSectionProps {
  activeViewId: string;
  linkedViewId?: string;
  onLinkView: (targetViewId: string | null) => void;
  onCreateLinkedView: () => void;
  onDrillIntoView: (targetViewId: string) => void;
}

const LinkedViewSection = ({
  activeViewId,
  linkedViewId,
  onLinkView,
  onCreateLinkedView,
  onDrillIntoView
}: LinkedViewSectionProps) => {
  const views = useEditorStore((s) => s.document.views);
  const candidateViews = useMemo(
    () => views.filter((view) => view.id !== activeViewId),
    [activeViewId, views]
  );
  const linkedView = linkedViewId ? views.find((view) => view.id === linkedViewId) : undefined;

  return (
    <div className="flex flex-col gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/65 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor="inspector-linked-view"
          className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]"
        >
          <ZoomIn className="h-3.5 w-3.5 text-[var(--accent)]" />
          <span>Zoom-In Detail View</span>
        </label>
        {linkedView && (
          <button
            type="button"
            onClick={() => onLinkView(null)}
            className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Unlink
          </button>
        )}
      </div>

      <select
        id="inspector-linked-view"
        aria-label="Zoom-in detail view"
        value={linkedView?.id ?? ''}
        onChange={(event) => {
          const nextValue = event.target.value;
          onLinkView(nextValue.length > 0 ? nextValue : null);
        }}
        className={cn(
          'h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2 text-xs',
          'text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none'
        )}
      >
        <option value="">None (no drill-down)</option>
        {candidateViews.map((view) => {
          const depth = getViewDepth(views, view.id);
          const prefix = depth > 0 ? `${'↳ '.repeat(Math.min(depth, 3))}` : '';
          return (
            <option key={view.id} value={view.id}>
              {`${prefix}${view.name}`}
            </option>
          );
        })}
      </select>

      {linkedView ? (
        <Button
          size="sm"
          variant="default"
          data-testid="inspector-zoom-in-btn"
          onClick={() => onDrillIntoView(linkedView.id)}
          className="w-full"
        >
          <ZoomIn className="h-3.5 w-3.5" />
          <span className="truncate">{`Zoom into ${linkedView.name}`}</span>
        </Button>
      ) : (
        <Button
          size="sm"
          variant="secondary"
          data-testid="inspector-create-detail-view-btn"
          onClick={onCreateLinkedView}
          className="w-full"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Create Zoom-In View</span>
        </Button>
      )}
    </div>
  );
};

interface NodeInspectorProps {
  viewId: string;
  nodeItem: NodeItem;
  viewNode: ViewNode;
}

const NodeInspector = ({ viewId, nodeItem, viewNode }: NodeInspectorProps) => {
  const customIcons = useEditorStore((s) => s.document.customIcons);
  const overlays = useEditorStore((s) => s.document.overlays);
  const colors = useEditorStore((s) => s.document.colors);
  const executeCommand = useEditorStore((s) => s.executeCommand);
  const executeCommands = useEditorStore((s) => s.executeCommands);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const addCustomIcon = useEditorStore((s) => s.addCustomIcon);
  const linkNodeToView = useEditorStore((s) => s.linkNodeToView);
  const createLinkedViewForNode = useEditorStore((s) => s.createLinkedViewForNode);
  const drillIntoView = useEditorStore((s) => s.drillIntoView);

  const [nameDraft, setNameDraft] = useState(nodeItem.name);
  const [descDraft, setDescDraft] = useState(nodeItem.description ?? '');
  const [ipDraft, setIpDraft] = useState(nodeItem.ip ?? '');
  const [subtitleDraft, setSubtitleDraft] = useState(nodeItem.subtitle ?? '');
  const [previewMarkdown, setPreviewMarkdown] = useState(false);
  const [tileXDraft, setTileXDraft] = useState(String(viewNode.tile.x));
  const [tileYDraft, setTileYDraft] = useState(String(viewNode.tile.y));

  useEffect(() => {
    setNameDraft(nodeItem.name);
    setDescDraft(nodeItem.description ?? '');
    setIpDraft(nodeItem.ip ?? '');
    setSubtitleDraft(nodeItem.subtitle ?? '');
  }, [nodeItem.name, nodeItem.description, nodeItem.ip, nodeItem.subtitle]);

  useEffect(() => {
    setTileXDraft(String(viewNode.tile.x));
    setTileYDraft(String(viewNode.tile.y));
  }, [viewNode.tile.x, viewNode.tile.y]);

  const catalogIcons = useMemo(() => getAllCatalogIcons(customIcons), [customIcons]);
  const colorMap = useMemo(() => new Map(colors.map((c) => [c.id, c.value])), [colors]);
  const activeIconEntry = catalogIcons.find((entry) => entry.id === nodeItem.icon);
  const activeCustomIcon = customIcons.find((icon) => icon.id === nodeItem.icon);

  const commitNodeFields = (patch: {
    name?: string;
    icon?: string;
    description?: string;
    ip?: string | null;
    subtitle?: string | null;
    overlays?: string[] | null;
    labelHeight?: number;
    iconScale?: number | null;
  }) => {
    const nextName = (patch.name ?? nameDraft).trim();
    if (!nextName) {
      setNameDraft(nodeItem.name);
      return;
    }
    const nextLabelHeight = patch.labelHeight ?? viewNode.labelHeight;
    const nextIconScale =
      patch.iconScale === null
        ? undefined
        : patch.iconScale !== undefined
          ? patch.iconScale
          : viewNode.iconScale;
    const nextIp = patch.ip !== undefined ? patch.ip : undefined;
    const nextSubtitle = patch.subtitle !== undefined ? patch.subtitle : undefined;
    const nextOverlays = patch.overlays !== undefined ? patch.overlays : undefined;
    executeCommand({
      type: 'upsertNode',
      viewId,
      id: nodeItem.id,
      name: nextName,
      icon: patch.icon ?? nodeItem.icon,
      description: patch.description ?? descDraft,
      ...(nodeItem.tags ? { tags: nodeItem.tags } : {}),
      ...(nextIp !== undefined ? { ip: nextIp } : {}),
      ...(nextSubtitle !== undefined ? { subtitle: nextSubtitle } : {}),
      ...(nextOverlays !== undefined ? { overlays: nextOverlays } : {}),
      tile: viewNode.tile,
      ...(nextLabelHeight !== undefined && nextLabelHeight > 0
        ? { labelHeight: nextLabelHeight }
        : {}),
      ...(nextIconScale !== undefined && Math.abs(nextIconScale - 1) > 0.005
        ? { iconScale: Number(nextIconScale.toFixed(2)) }
        : {})
    });
  };

  const commitIp = () => {
    const trimmed = ipDraft.trim();
    const current = nodeItem.ip ?? '';
    if (trimmed === current) return;
    commitNodeFields({ ip: trimmed.length > 0 ? trimmed : null });
  };

  const commitSubtitle = () => {
    const trimmed = subtitleDraft.trim();
    const current = nodeItem.subtitle ?? '';
    if (trimmed === current) return;
    commitNodeFields({ subtitle: trimmed.length > 0 ? trimmed : null });
  };

  const toggleNodeOverlay = (overlayId: string) => {
    const current = nodeItem.overlays ?? [];
    const exists = current.includes(overlayId);
    const next = exists ? current.filter((id) => id !== overlayId) : [...current, overlayId];
    commitNodeFields({ overlays: next.length > 0 ? next : null });
  };

  const isIpInvalid =
    ipDraft.trim().length > 0 &&
    !/^\.(?:25[0-5]|2[0-4]\d|1?\d?\d)$/.test(ipDraft.trim()) &&
    !isValidIpAddress(ipDraft.trim());

  const effectiveIconScale = resolveEffectiveIconScale(activeCustomIcon?.scale, viewNode.iconScale);
  const effectiveIconScalePct = Math.round(effectiveIconScale * 100);
  const customBaselineScale = activeCustomIcon?.scale ?? 1;
  const canApplyScaleToAll =
    Boolean(activeCustomIcon) && Math.abs(effectiveIconScale - customBaselineScale) > 0.005;

  const handleIconScaleChange = (nextPct: number) => {
    if (!Number.isFinite(nextPct)) return;
    const desiredEffective = nextPct / 100;
    const nextNodeMultiplier = Math.max(
      MIN_ICON_SCALE,
      Math.min(MAX_ICON_SCALE, desiredEffective / customBaselineScale)
    );
    if (Math.abs(nextNodeMultiplier - 1) <= 0.005) {
      commitNodeFields({ iconScale: null });
    } else {
      commitNodeFields({ iconScale: Number(nextNodeMultiplier.toFixed(2)) });
    }
  };

  const handleResetIconScale = () => {
    if (viewNode.iconScale !== undefined) {
      commitNodeFields({ iconScale: null });
      return;
    }
    if (activeCustomIcon && activeCustomIcon.scale !== undefined) {
      const { scale: _omitted, ...restIcon } = activeCustomIcon;
      addCustomIcon(restIcon);
    }
  };

  const handleApplyIconScaleToAll = () => {
    if (!activeCustomIcon) return;
    const state = useEditorStore.getState();
    const normalizedScale = Number(effectiveIconScale.toFixed(2));
    const { scale: _prevScale, ...iconWithoutScale } = activeCustomIcon;
    const commands: DiagramCommand[] = [
      {
        type: 'upsertCustomIcon',
        icon:
          Math.abs(normalizedScale - 1) > 0.005
            ? { ...iconWithoutScale, scale: normalizedScale }
            : iconWithoutScale
      }
    ];

    const matchingItemIds = new Set(
      state.document.items
        .filter((item) => item.icon === activeCustomIcon.id)
        .map((item) => item.id)
    );
    const itemById = new Map(state.document.items.map((item) => [item.id, item]));

    for (const view of state.document.views) {
      for (const candidate of view.items) {
        if (!matchingItemIds.has(candidate.id) || candidate.iconScale === undefined) continue;
        const item = itemById.get(candidate.id);
        if (!item) continue;
        commands.push({
          type: 'upsertNode',
          viewId: view.id,
          id: candidate.id,
          name: item.name,
          icon: item.icon,
          ...(item.description !== undefined ? { description: item.description } : {}),
          ...(item.tags !== undefined ? { tags: [...item.tags] } : {}),
          tile: candidate.tile,
          ...(candidate.labelHeight !== undefined ? { labelHeight: candidate.labelHeight } : {})
        });
      }
    }

    executeCommands(commands);
  };

  const commitTileCoords = () => {
    const nextX = Number.parseInt(tileXDraft, 10);
    const nextY = Number.parseInt(tileYDraft, 10);
    if (!Number.isInteger(nextX) || !Number.isInteger(nextY)) {
      setTileXDraft(String(viewNode.tile.x));
      setTileYDraft(String(viewNode.tile.y));
      return;
    }
    if (nextX !== viewNode.tile.x || nextY !== viewNode.tile.y) {
      const currentDoc = useEditorStore.getState().document;
      const activeView = currentDoc.views.find((v) => v.id === viewId) ?? currentDoc.views[0];
      const occupied = activeView?.items.some(
        (existing) =>
          existing.id !== viewNode.id && existing.tile.x === nextX && existing.tile.y === nextY
      );
      if (occupied) {
        setTileXDraft(String(viewNode.tile.x));
        setTileYDraft(String(viewNode.tile.y));
        return;
      }
      executeCommand({
        type: 'moveNodes',
        viewId,
        moves: [{ id: viewNode.id, tile: { x: nextX, y: nextY } }]
      });
    }
  };

  const sanitizedPreviewNodes = useMemo(() => renderSanitizedMarkdownNodes(descDraft), [descDraft]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor="inspector-node-name"
          className="text-[11px] font-medium text-[var(--text-muted)]"
        >
          Name
        </label>
        <Input
          id="inspector-node-name"
          value={nameDraft}
          onChange={(event) => setNameDraft(event.target.value)}
          onBlur={() => commitNodeFields({ name: nameDraft })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitNodeFields({ name: nameDraft });
            }
          }}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor="inspector-node-icon"
          className="text-[11px] font-medium text-[var(--text-muted)]"
        >
          Icon
        </label>
        <div className="flex items-center gap-2">
          <span
            style={
              activeIconEntry
                ? {
                    backgroundColor: `${activeIconEntry.accentColor}22`,
                    borderColor: `${activeIconEntry.accentColor}66`,
                    color: activeIconEntry.accentColor
                  }
                : undefined
            }
            className="flex h-8 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] font-mono text-[10px] font-bold"
          >
            {activeIconEntry?.url ? (
              <img
                src={activeIconEntry.url}
                alt={activeIconEntry.name}
                className="h-5 w-5 object-contain"
              />
            ) : (
              (activeIconEntry?.glyph ?? 'ICO')
            )}
          </span>
          <select
            id="inspector-node-icon"
            value={nodeItem.icon}
            onChange={(event) => commitNodeFields({ icon: event.target.value })}
            className={cn(
              'h-8 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 text-xs',
              'text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none'
            )}
          >
            {catalogIcons.map((icon) => (
              <option key={icon.id} value={icon.id}>
                {icon.name}
              </option>
            ))}
          </select>
        </div>

        {activeCustomIcon && (
          <div className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-2 py-1.5">
            <span className="text-[11px] text-[var(--text-secondary)]">Icon Rendering</span>
            <div className="flex gap-1">
              <button
                type="button"
                aria-pressed={!activeCustomIcon.isIsometric}
                onClick={() => addCustomIcon({ ...activeCustomIcon, isIsometric: false })}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                  !activeCustomIcon.isIsometric
                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                2.5D Tile
              </button>
              <button
                type="button"
                aria-pressed={activeCustomIcon.isIsometric}
                onClick={() => addCustomIcon({ ...activeCustomIcon, isIsometric: true })}
                className={cn(
                  'rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer',
                  activeCustomIcon.isIsometric
                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                Upright / 3D
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Description</span>
          <button
            type="button"
            onClick={() => {
              if (!previewMarkdown && descDraft !== (nodeItem.description ?? '')) {
                commitNodeFields({ description: descDraft });
              }
              setPreviewMarkdown((prev) => !prev);
            }}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
          >
            {previewMarkdown ? (
              <>
                <Pencil className="h-3 w-3" />
                Edit
              </>
            ) : (
              <>
                <Eye className="h-3 w-3" />
                Preview
              </>
            )}
          </button>
        </div>

        {previewMarkdown ? (
          <div
            data-testid="node-description-preview"
            className="min-h-[76px] space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2 text-xs text-[var(--text-primary)]"
          >
            {sanitizedPreviewNodes}
          </div>
        ) : (
          <textarea
            aria-label="Node description"
            value={descDraft}
            onChange={(event) => setDescDraft(event.target.value)}
            onBlur={() => commitNodeFields({ description: descDraft })}
            placeholder="Supports Markdown (**bold**, `code`, - lists)..."
            rows={3}
            className={cn(
              'w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2 text-xs',
              'text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none'
            )}
          />
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="inspector-node-label-height"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Label Height
          </label>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              {(viewNode.labelHeight ?? 0) === 0 ? 'Default' : `${viewNode.labelHeight}px`}
            </span>
            {(viewNode.labelHeight ?? 0) > 0 && (
              <button
                type="button"
                onClick={() => commitNodeFields({ labelHeight: 0 })}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          id="inspector-node-label-height"
          type="range"
          aria-label="Label height"
          min={0}
          max={280}
          step={10}
          value={viewNode.labelHeight ?? 0}
          onPointerDown={() => beginTransaction()}
          onPointerUp={() => commitTransaction()}
          onPointerCancel={() => commitTransaction()}
          onChange={(event) => {
            const nextValue = Number.parseInt(event.target.value, 10);
            commitNodeFields({
              labelHeight: Number.isFinite(nextValue) && nextValue > 0 ? nextValue : 0
            });
          }}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--surface-subtle)] accent-[var(--accent)]"
        />
        <p className="text-[10px] text-[var(--text-muted)]">
          Lift label above icon with a dotted guide line to avoid overlaps.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="inspector-node-icon-scale"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Icon Scale
          </label>
          <div className="flex items-center gap-1.5">
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              {`${effectiveIconScalePct}%`}
            </span>
            {canApplyScaleToAll && (
              <button
                type="button"
                onClick={handleApplyIconScaleToAll}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Apply to all
              </button>
            )}
            {(effectiveIconScalePct !== 100 || viewNode.iconScale !== undefined) && (
              <button
                type="button"
                onClick={handleResetIconScale}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          id="inspector-node-icon-scale"
          type="range"
          aria-label="Icon scale"
          min={50}
          max={200}
          step={5}
          value={Math.max(50, Math.min(200, effectiveIconScalePct))}
          onPointerDown={() => beginTransaction()}
          onPointerUp={() => commitTransaction()}
          onPointerCancel={() => commitTransaction()}
          onChange={(event) => handleIconScaleChange(Number.parseInt(event.target.value, 10))}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--surface-subtle)] accent-[var(--accent)]"
        />
        <p className="text-[10px] text-[var(--text-muted)]">
          Normalize oversized or small icons from mixed icon packs.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-node-x"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Tile X
          </label>
          <Input
            id="inspector-node-x"
            type="number"
            step={1}
            value={tileXDraft}
            onChange={(event) => setTileXDraft(event.target.value)}
            onBlur={commitTileCoords}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitTileCoords();
              }
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-node-y"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Tile Y
          </label>
          <Input
            id="inspector-node-y"
            type="number"
            step={1}
            value={tileYDraft}
            onChange={(event) => setTileYDraft(event.target.value)}
            onBlur={commitTileCoords}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitTileCoords();
              }
            }}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-node-ip"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            IP Address
          </label>
          <Input
            id="inspector-node-ip"
            value={ipDraft}
            onChange={(event) => setIpDraft(event.target.value)}
            onBlur={commitIp}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitIp();
              }
            }}
            placeholder="10.10.20.15"
            className={cn('font-mono', isIpInvalid && 'border-amber-500 focus:border-amber-500')}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-node-subtitle"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Sub-label
          </label>
          <Input
            id="inspector-node-subtitle"
            value={subtitleDraft}
            onChange={(event) => setSubtitleDraft(event.target.value)}
            onBlur={commitSubtitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitSubtitle();
              }
            }}
            placeholder="eth0 / role"
            className="font-mono"
          />
        </div>
      </div>

      {overlays.length > 0 && (
        <div className="flex flex-col gap-1.5" data-testid="inspector-node-overlays">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Overlays</span>
          <div className="flex flex-wrap gap-1.5">
            {overlays.map((overlay) => {
              const active = Boolean(nodeItem.overlays?.includes(overlay.id));
              const dotColor =
                (overlay.color ? colorMap.get(overlay.color) : undefined) ??
                overlay.color ??
                '#6366f1';
              return (
                <button
                  key={overlay.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleNodeOverlay(overlay.id)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition-colors cursor-pointer',
                    active
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span>{overlay.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <LinkedViewSection
        activeViewId={viewId}
        linkedViewId={viewNode.linkedViewId}
        onLinkView={(targetViewId) => linkNodeToView(nodeItem.id, targetViewId)}
        onCreateLinkedView={() => {
          createLinkedViewForNode(nodeItem.id);
        }}
        onDrillIntoView={drillIntoView}
      />
    </div>
  );
};

const BADGE_EDGE_LABELS: Record<ZoneNetworkBadgeEdge, string> = {
  'bottom-right': 'Bottom-Right',
  'bottom-left': 'Bottom-Left',
  'top-left': 'Top-Left',
  'top-right': 'Top-Right'
};

const BADGE_DIAMOND_EDGES: Record<
  ZoneNetworkBadgeEdge,
  { x1: number; y1: number; x2: number; y2: number }
> = {
  'top-left': { x1: 10, y1: 26, x2: 44, y2: 9 },
  'top-right': { x1: 44, y1: 9, x2: 78, y2: 26 },
  'bottom-right': { x1: 44, y1: 43, x2: 78, y2: 26 },
  'bottom-left': { x1: 10, y1: 26, x2: 44, y2: 43 }
};

interface ZoneInspectorProps {
  viewId: string;
  zone: Zone;
  colors: readonly DiagramColor[];
}

const ZoneInspector = ({ viewId, zone, colors }: ZoneInspectorProps) => {
  const executeCommand = useEditorStore((s) => s.executeCommand);
  const renumberZoneSubnet = useEditorStore((s) => s.renumberZoneSubnet);
  const document = useEditorStore((s) => s.document);
  const linkZoneToView = useEditorStore((s) => s.linkZoneToView);
  const createLinkedViewForZone = useEditorStore((s) => s.createLinkedViewForZone);
  const drillIntoView = useEditorStore((s) => s.drillIntoView);

  const [labelDraft, setLabelDraft] = useState(zone.label ?? '');
  const [vlanDraft, setVlanDraft] = useState(
    zone.network?.vlanId !== undefined ? String(zone.network.vlanId) : ''
  );
  const [cidrDraft, setCidrDraft] = useState(zone.network?.cidr ?? '');
  const [gatewayDraft, setGatewayDraft] = useState(zone.network?.gateway ?? '');
  const [noteDraft, setNoteDraft] = useState(zone.network?.note ?? '');

  useEffect(() => {
    setLabelDraft(zone.label ?? '');
  }, [zone.label]);

  useEffect(() => {
    setVlanDraft(zone.network?.vlanId !== undefined ? String(zone.network.vlanId) : '');
    setCidrDraft(zone.network?.cidr ?? '');
    setGatewayDraft(zone.network?.gateway ?? '');
    setNoteDraft(zone.network?.note ?? '');
  }, [zone.network?.vlanId, zone.network?.cidr, zone.network?.gateway, zone.network?.note]);

  const commitZone = (patch: { label?: string; color?: string; network?: ZoneNetwork | null }) => {
    executeCommand({
      type: 'upsertZone',
      viewId,
      id: zone.id,
      from: zone.from,
      to: zone.to,
      label: patch.label ?? labelDraft,
      ...(patch.color !== undefined || zone.color !== undefined
        ? { color: patch.color ?? zone.color }
        : {}),
      ...(patch.network !== undefined ? { network: patch.network } : {})
    });
  };

  const commitNetworkPatch = (overrides?: Partial<Record<keyof ZoneNetwork, string>>) => {
    const rawVlan = (overrides?.vlanId ?? vlanDraft).trim();
    const rawCidr = (overrides?.cidr ?? cidrDraft).trim();
    const rawGateway = (overrides?.gateway ?? gatewayDraft).trim();
    const rawNote = (overrides?.note ?? noteDraft).trim();
    const nextBadgeEdge = (overrides?.badgeEdge ?? zone.network?.badgeEdge) as
      | ZoneNetworkBadgeEdge
      | undefined;

    const parsedVlan = rawVlan.length > 0 ? Number.parseInt(rawVlan, 10) : undefined;
    const validVlan =
      parsedVlan !== undefined &&
      Number.isInteger(parsedVlan) &&
      parsedVlan >= 1 &&
      parsedVlan <= 4094
        ? parsedVlan
        : undefined;

    const nextNetwork: ZoneNetwork = {
      ...(validVlan !== undefined ? { vlanId: validVlan } : {}),
      ...(rawCidr.length > 0 ? { cidr: rawCidr } : {}),
      ...(rawGateway.length > 0 ? { gateway: rawGateway } : {}),
      ...(rawNote.length > 0 ? { note: rawNote } : {}),
      ...(nextBadgeEdge ? { badgeEdge: nextBadgeEdge } : {})
    };
    commitZone({ network: nextNetwork });
  };

  const currentBadgeEdge: ZoneNetworkBadgeEdge = zone.network?.badgeEdge ?? 'bottom-right';
  const orderedDiamondEdges = [
    ...ZONE_NETWORK_BADGE_EDGES.filter((edge) => edge !== currentBadgeEdge),
    currentBadgeEdge
  ];

  const isNetworkEnabled = Boolean(zone.network);
  const trimmedCidrDraft = cidrDraft.trim();
  const isCidrInvalid = trimmedCidrDraft.length > 0 && !isValidCidr(trimmedCidrDraft);
  const isGatewayInvalid = gatewayDraft.trim().length > 0 && !isValidIpAddress(gatewayDraft.trim());

  const previousCidr = zone.network?.cidr?.trim() ?? '';
  const memberRenumberCount = useMemo(() => {
    if (!previousCidr || !parseIpv4Cidr(previousCidr)) return 0;
    const activeView = document.views.find((v) => v.id === viewId) ?? document.views[0];
    if (!activeView) return 0;
    const itemMap = new Map(document.items.map((item) => [item.id, item]));
    let count = 0;
    for (const viewNode of activeView.items) {
      if (!isTileInsideZone(viewNode.tile, zone)) continue;
      const ip = itemMap.get(viewNode.id)?.ip?.trim();
      if (ip && isIpv4InCidr(ip, previousCidr)) {
        count += 1;
      }
    }
    return count;
  }, [document.items, document.views, previousCidr, viewId, zone]);

  const canRenumber =
    isNetworkEnabled &&
    memberRenumberCount > 0 &&
    Boolean(parseIpv4Cidr(previousCidr)) &&
    Boolean(parseIpv4Cidr(trimmedCidrDraft)) &&
    parseIpv4Cidr(previousCidr)?.raw !== parseIpv4Cidr(trimmedCidrDraft)?.raw;

  const widthTiles = Math.abs(zone.to.x - zone.from.x) + 1;
  const heightTiles = Math.abs(zone.to.y - zone.from.y) + 1;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor="inspector-zone-label"
          className="text-[11px] font-medium text-[var(--text-muted)]"
        >
          Zone Label
        </label>
        <Input
          id="inspector-zone-label"
          value={labelDraft}
          onChange={(event) => setLabelDraft(event.target.value)}
          onBlur={() => commitZone({ label: labelDraft })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitZone({ label: labelDraft });
            }
          }}
          placeholder="e.g. VPC / Production"
        />
      </div>

      <ColorSwatches
        colors={colors}
        selectedColor={zone.color}
        onSelect={(colorId) => commitZone({ color: colorId })}
      />

      <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)]/65 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Network className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span className="text-[11px] font-medium text-[var(--text-primary)]">
              Network / Subnet
            </span>
          </div>
          <Switch
            checked={isNetworkEnabled}
            onCheckedChange={(enabled) => commitZone({ network: enabled ? {} : null })}
            ariaLabel="Network / Subnet"
          />
        </div>

        {isNetworkEnabled && (
          <div className="flex flex-col gap-2 pt-1">
            <div className="grid grid-cols-3 gap-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="inspector-zone-vlan"
                  className="text-[10.5px] font-medium text-[var(--text-muted)]"
                >
                  VLAN ID
                </label>
                <Input
                  id="inspector-zone-vlan"
                  type="number"
                  min={1}
                  max={4094}
                  value={vlanDraft}
                  onChange={(event) => setVlanDraft(event.target.value)}
                  onBlur={() => commitNetworkPatch()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitNetworkPatch();
                    }
                  }}
                  placeholder="20"
                  className="font-mono"
                />
              </div>
              <div className="col-span-2 flex flex-col gap-1">
                <label
                  htmlFor="inspector-zone-cidr"
                  className="text-[10.5px] font-medium text-[var(--text-muted)]"
                >
                  CIDR
                </label>
                <Input
                  id="inspector-zone-cidr"
                  value={cidrDraft}
                  onChange={(event) => setCidrDraft(event.target.value)}
                  onBlur={() => commitNetworkPatch()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      commitNetworkPatch();
                    }
                  }}
                  placeholder="10.10.20.0/24"
                  className={cn(
                    'font-mono',
                    isCidrInvalid && 'border-rose-500 focus:border-rose-500'
                  )}
                />
              </div>
            </div>

            {canRenumber && (
              <Button
                size="sm"
                variant="secondary"
                data-testid="renumber-zone-ips-btn"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => renumberZoneSubnet(zone.id, trimmedCidrDraft)}
                className="w-full"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{`Renumber member IPs (${memberRenumberCount})`}</span>
              </Button>
            )}

            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-zone-gateway"
                className="text-[10.5px] font-medium text-[var(--text-muted)]"
              >
                Gateway
              </label>
              <Input
                id="inspector-zone-gateway"
                value={gatewayDraft}
                onChange={(event) => setGatewayDraft(event.target.value)}
                onBlur={() => commitNetworkPatch()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitNetworkPatch();
                  }
                }}
                placeholder="10.10.20.1"
                className={cn(
                  'font-mono',
                  isGatewayInvalid && 'border-amber-500 focus:border-amber-500'
                )}
              />
            </div>

            <div className="flex flex-col gap-1">
              <label
                htmlFor="inspector-zone-note"
                className="text-[10.5px] font-medium text-[var(--text-muted)]"
              >
                Policy / Note
              </label>
              <Input
                id="inspector-zone-note"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
                onBlur={() => commitNetworkPatch()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    commitNetworkPatch();
                  }
                }}
                placeholder="e.g. Isolated IoT VLAN"
              />
            </div>

            <div className="flex flex-col gap-1 pt-0.5">
              <span className="text-[10.5px] font-medium text-[var(--text-muted)]">
                Badge Position
              </span>
              <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] px-2.5 py-1.5">
                <button
                  type="button"
                  aria-label="Cycle network badge edge"
                  title="Cycle badge edge clockwise"
                  onClick={() =>
                    commitNetworkPatch({
                      badgeEdge: nextZoneNetworkBadgeEdge(currentBadgeEdge)
                    })
                  }
                  className={cn(
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)]',
                    'bg-[var(--surface-subtle)] text-[var(--text-primary)] transition-all cursor-pointer',
                    'hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]',
                    'active:scale-95 active:rotate-45',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]'
                  )}
                >
                  <RotateCw className="h-3.5 w-3.5" />
                </button>

                {/* biome-ignore lint/a11y/useSemanticElements: SVG container groups interactive edge segments; fieldset is invalid for inline SVG. */}
                <svg
                  viewBox="0 0 88 52"
                  className="h-[46px] w-[78px] shrink-0 overflow-visible"
                  role="group"
                  aria-label="Network badge edge selector"
                >
                  <polygon
                    points="44,9 78,26 44,43 10,26"
                    fill="var(--accent)"
                    fillOpacity={0.08}
                    stroke="none"
                  />
                  {orderedDiamondEdges.map((edge) => {
                    const seg = BADGE_DIAMOND_EDGES[edge];
                    const isActive = edge === currentBadgeEdge;
                    const midX = (seg.x1 + seg.x2) / 2;
                    const midY = (seg.y1 + seg.y2) / 2;
                    const edgeLabel = BADGE_EDGE_LABELS[edge];
                    return (
                      // biome-ignore lint/a11y/useSemanticElements: SVG edge segments cannot use HTML button elements.
                      <g
                        key={edge}
                        role="button"
                        tabIndex={0}
                        aria-label={`${edgeLabel} badge edge`}
                        aria-pressed={isActive}
                        data-badge-edge-option={edge}
                        className="cursor-pointer focus:outline-none"
                        onClick={() => commitNetworkPatch({ badgeEdge: edge })}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            commitNetworkPatch({ badgeEdge: edge });
                          }
                        }}
                      >
                        <title>{edgeLabel}</title>
                        <line
                          x1={seg.x1}
                          y1={seg.y1}
                          x2={seg.x2}
                          y2={seg.y2}
                          stroke="transparent"
                          strokeWidth={11}
                          strokeLinecap="round"
                        />
                        <line
                          x1={seg.x1}
                          y1={seg.y1}
                          x2={seg.x2}
                          y2={seg.y2}
                          stroke={isActive ? 'var(--accent)' : 'var(--border-subtle)'}
                          strokeWidth={isActive ? 3 : 1.75}
                          strokeLinecap="round"
                        />
                        {isActive && (
                          <circle cx={midX} cy={midY} r={3.2} fill="var(--accent)" stroke="none" />
                        )}
                      </g>
                    );
                  })}
                </svg>

                <span
                  data-testid="zone-badge-edge-label"
                  className="min-w-0 flex-1 text-right font-mono text-[10.5px] font-medium text-[var(--text-secondary)]"
                >
                  {BADGE_EDGE_LABELS[currentBadgeEdge]}
                </span>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
        <div className="flex justify-between">
          <span className="text-[var(--text-muted)]">Bounds</span>
          <span className="font-mono">
            ({zone.from.x}, {zone.from.y}) → ({zone.to.x}, {zone.to.y})
          </span>
        </div>
        <div className="mt-1 flex justify-between">
          <span className="text-[var(--text-muted)]">Size</span>
          <span className="font-mono">
            {widthTiles} × {heightTiles} tiles
          </span>
        </div>
      </div>

      <LinkedViewSection
        activeViewId={viewId}
        linkedViewId={zone.linkedViewId}
        onLinkView={(targetViewId) => linkZoneToView(zone.id, targetViewId)}
        onCreateLinkedView={() => {
          createLinkedViewForZone(zone.id);
        }}
        onDrillIntoView={drillIntoView}
      />
    </div>
  );
};

const CONNECTOR_STYLES: readonly ConnectorStyle[] = ['SOLID', 'DASHED', 'DOTTED'];
const CONNECTOR_DIRECTIONS: readonly { id: ConnectorDirection; label: string }[] = [
  { id: 'FORWARD', label: 'Forward' },
  { id: 'BACKWARD', label: 'Back' },
  { id: 'BIDIRECTIONAL', label: 'Both' },
  { id: 'NONE', label: 'None' }
];

interface ConnectorInspectorProps {
  viewId: string;
  connector: Connector;
  colors: readonly DiagramColor[];
}

const ConnectorInspector = ({ viewId, connector, colors }: ConnectorInspectorProps) => {
  const executeCommand = useEditorStore((s) => s.executeCommand);
  const beginTransaction = useEditorStore((s) => s.beginTransaction);
  const commitTransaction = useEditorStore((s) => s.commitTransaction);
  const [descDraft, setDescDraft] = useState(connector.description ?? '');
  const [speedDraft, setSpeedDraft] = useState(connector.speed ?? '');

  useEffect(() => {
    setDescDraft(connector.description ?? '');
    setSpeedDraft(connector.speed ?? '');
  }, [connector.description, connector.speed]);

  const route = extractConnectorRoute(connector);
  const waypoints = route?.waypoints ?? [];
  const canEditEndpoints = route !== null;
  const labelPositionPct = Math.round((connector.labelPosition ?? 0.5) * 100);

  const commitConnector = (patch: {
    description?: string;
    labelPosition?: number | null;
    style?: ConnectorStyle;
    direction?: ConnectorDirection;
    color?: string;
    waypoints?: Coords[];
    animated?: boolean;
    category?: ConnectorCategory | null;
    speed?: string | null;
  }) => {
    if (!route) return;
    const nextDescription =
      patch.description !== undefined
        ? patch.description
        : descDraft !== (connector.description ?? '')
          ? descDraft
          : connector.description;
    const nextLabelPosition =
      patch.labelPosition === null
        ? undefined
        : patch.labelPosition !== undefined
          ? patch.labelPosition
          : connector.labelPosition;
    const nextAnimated = patch.animated !== undefined ? patch.animated : connector.animated;
    const { labelPosition: _prevPos, animated: _prevAnimated, ...connectorBase } = connector;
    const overrides: { category?: ConnectorCategory | null; speed?: string | null } = {};
    if (patch.category !== undefined) overrides.category = patch.category;
    if (patch.speed !== undefined) overrides.speed = patch.speed;
    executeCommand(
      buildConnectNodesCommand(
        viewId,
        {
          ...connectorBase,
          style: patch.style ?? connector.style,
          direction: patch.direction ?? connector.direction,
          ...(nextDescription !== undefined ? { description: nextDescription } : {}),
          ...(nextLabelPosition !== undefined && Math.abs(nextLabelPosition - 0.5) > 0.005
            ? { labelPosition: Number(nextLabelPosition.toFixed(2)) }
            : {}),
          ...(patch.color !== undefined || connector.color !== undefined
            ? { color: patch.color ?? connector.color }
            : {}),
          ...(nextAnimated ? { animated: true } : {})
        },
        route.sourceItemId,
        route.targetItemId,
        patch.waypoints ?? route.waypoints,
        overrides
      )
    );
  };

  const handleCategoryChange = (rawValue: string) => {
    if (!rawValue) {
      commitConnector({ category: null });
      return;
    }
    const nextCategory = rawValue as ConnectorCategory;
    const preset = getConnectorCategoryMeta(nextCategory);
    if (preset) {
      commitConnector({
        category: nextCategory,
        style: preset.style,
        color: preset.color
      });
    } else {
      commitConnector({ category: nextCategory });
    }
  };

  const commitSpeed = () => {
    const trimmed = speedDraft.trim();
    const current = connector.speed ?? '';
    if (trimmed === current) return;
    commitConnector({ speed: trimmed.length > 0 ? trimmed : null });
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor="inspector-conn-label"
          className="text-[11px] font-medium text-[var(--text-muted)]"
        >
          Label / Protocol
        </label>
        <Input
          id="inspector-conn-label"
          value={descDraft}
          disabled={!canEditEndpoints}
          onChange={(event) => setDescDraft(event.target.value)}
          onBlur={() => commitConnector({ description: descDraft })}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              commitConnector({ description: descDraft });
            }
          }}
          placeholder="e.g. HTTPS / gRPC"
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-conn-category"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Link Category
          </label>
          <select
            id="inspector-conn-category"
            value={connector.category ?? ''}
            disabled={!canEditEndpoints}
            onChange={(event) => handleCategoryChange(event.target.value)}
            className={cn(
              'h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 text-xs',
              'text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'
            )}
          >
            <option value="">None</option>
            {CONNECTOR_CATEGORIES.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-conn-speed"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Speed / Tag
          </label>
          <Input
            id="inspector-conn-speed"
            value={speedDraft}
            disabled={!canEditEndpoints}
            onChange={(event) => setSpeedDraft(event.target.value)}
            onBlur={commitSpeed}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitSpeed();
              }
            }}
            placeholder="10G / Trunk +3"
            className="font-mono"
          />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="inspector-conn-label-pos"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Label Position
          </label>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              {labelPositionPct === 50 ? 'Center' : `${labelPositionPct}%`}
            </span>
            {labelPositionPct !== 50 && (
              <button
                type="button"
                disabled={!canEditEndpoints}
                onClick={() => commitConnector({ labelPosition: null })}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Reset
              </button>
            )}
          </div>
        </div>
        <input
          id="inspector-conn-label-pos"
          type="range"
          aria-label="Connector label position"
          min={5}
          max={95}
          step={5}
          disabled={!canEditEndpoints}
          value={Math.max(5, Math.min(95, labelPositionPct))}
          onPointerDown={() => beginTransaction()}
          onPointerUp={() => commitTransaction()}
          onPointerCancel={() => commitTransaction()}
          onChange={(event) => {
            const nextPct = Number.parseInt(event.target.value, 10);
            if (!Number.isFinite(nextPct)) return;
            commitConnector({ labelPosition: nextPct === 50 ? null : nextPct / 100 });
          }}
          className="h-1.5 w-full cursor-pointer appearance-none rounded-lg bg-[var(--surface-subtle)] accent-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50"
        />
        <p className="text-[10px] text-[var(--text-muted)]">
          Slide label along the connector path to avoid overlapping text.
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-[var(--text-muted)]">Line Style</span>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-subtle)] p-1">
          {CONNECTOR_STYLES.map((style) => (
            <button
              key={style}
              type="button"
              disabled={!canEditEndpoints}
              onClick={() => commitConnector({ style })}
              aria-pressed={connector.style === style}
              className={cn(
                'rounded-lg py-1 text-[10px] font-semibold transition-colors cursor-pointer',
                connector.style === style
                  ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {style}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-[11px] font-medium text-[var(--text-muted)]">Direction</span>
        <div className="grid grid-cols-2 gap-1 rounded-xl bg-[var(--surface-subtle)] p-1">
          {CONNECTOR_DIRECTIONS.map((dir) => (
            <button
              key={dir.id}
              type="button"
              disabled={!canEditEndpoints}
              onClick={() => commitConnector({ direction: dir.id })}
              aria-pressed={connector.direction === dir.id}
              className={cn(
                'rounded-lg py-1 text-[10px] font-semibold transition-colors cursor-pointer',
                connector.direction === dir.id
                  ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              )}
            >
              {dir.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-subtle)] px-2.5 py-2">
        <div className="flex flex-col">
          <span className="text-[11px] font-medium text-[var(--text-primary)]">Animated Flow</span>
          <span className="text-[10px] text-[var(--text-muted)]">
            Show flowing dashes along data direction
          </span>
        </div>
        <Switch
          checked={connector.animated === true}
          onCheckedChange={(animated) => commitConnector({ animated })}
          ariaLabel="Animated flow"
          disabled={!canEditEndpoints}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Routing</span>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-[var(--text-secondary)]">
              {waypoints.length === 0
                ? 'Auto-routed'
                : `${waypoints.length} custom bend${waypoints.length === 1 ? '' : 's'}`}
            </span>
            {canEditEndpoints && waypoints.length > 0 && (
              <button
                type="button"
                onClick={() => commitConnector({ waypoints: [] })}
                className="rounded px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] cursor-pointer"
              >
                Reset Path
              </button>
            )}
          </div>
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">
          Drag the line or handles to adjust path; double-click a bend to remove.
        </p>
      </div>

      <ColorSwatches
        colors={colors}
        selectedColor={connector.color}
        onSelect={(colorId) => commitConnector({ color: colorId })}
      />
    </div>
  );
};

interface TextBoxInspectorProps {
  viewId: string;
  textBox: TextBox;
}

const TextBoxInspector = ({ viewId, textBox }: TextBoxInspectorProps) => {
  const executeCommand = useEditorStore((s) => s.executeCommand);
  const [contentDraft, setContentDraft] = useState(textBox.content);
  const [sizeDraft, setSizeDraft] = useState(String(textBox.fontSize));

  useEffect(() => {
    setContentDraft(textBox.content);
    setSizeDraft(String(textBox.fontSize));
  }, [textBox.content, textBox.fontSize]);

  const commitTextBox = (patch: {
    content?: string;
    fontSize?: number;
    orientation?: 'X' | 'Y';
  }) => {
    const nextContent = (patch.content ?? contentDraft).trim();
    if (!nextContent) {
      setContentDraft(textBox.content);
      return;
    }
    executeCommand({
      type: 'upsertTextBox',
      viewId,
      id: textBox.id,
      tile: textBox.tile,
      content: nextContent,
      fontSize: patch.fontSize ?? textBox.fontSize,
      orientation: patch.orientation ?? textBox.orientation
    });
  };

  const commitFontSize = () => {
    const parsed = Number.parseInt(sizeDraft, 10);
    if (!Number.isFinite(parsed)) {
      setSizeDraft(String(textBox.fontSize));
      return;
    }
    const clamped = Math.min(120, Math.max(8, parsed));
    setSizeDraft(String(clamped));
    if (clamped !== textBox.fontSize) {
      commitTextBox({ fontSize: clamped });
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label
          htmlFor="inspector-tb-content"
          className="text-[11px] font-medium text-[var(--text-muted)]"
        >
          Content
        </label>
        <textarea
          id="inspector-tb-content"
          value={contentDraft}
          onChange={(event) => setContentDraft(event.target.value)}
          onBlur={() => commitTextBox({ content: contentDraft })}
          rows={3}
          className={cn(
            'w-full resize-y rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2 text-xs',
            'text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none'
          )}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <div className="flex flex-col gap-1">
          <label
            htmlFor="inspector-tb-size"
            className="text-[11px] font-medium text-[var(--text-muted)]"
          >
            Font Size
          </label>
          <Input
            id="inspector-tb-size"
            type="number"
            min={8}
            max={120}
            value={sizeDraft}
            onChange={(event) => setSizeDraft(event.target.value)}
            onBlur={commitFontSize}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                commitFontSize();
              }
            }}
          />
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Orientation</span>
          <div className="grid h-8 grid-cols-2 gap-1 rounded-lg bg-[var(--surface-subtle)] p-1">
            {(['X', 'Y'] as const).map((axis) => (
              <button
                key={axis}
                type="button"
                onClick={() => commitTextBox({ orientation: axis })}
                aria-pressed={textBox.orientation === axis}
                className={cn(
                  'rounded text-xs font-semibold transition-colors cursor-pointer',
                  textBox.orientation === axis
                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                )}
              >
                {axis}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};

interface MultiSelectionInspectorProps {
  selection: SelectionState;
  totalCount: number;
}

const MultiSelectionInspector = ({ selection, totalCount }: MultiSelectionInspectorProps) => {
  const parts = [
    { label: 'Nodes', count: selection.nodeIds.length },
    { label: 'Zones', count: selection.zoneIds.length },
    { label: 'Connectors', count: selection.connectorIds.length },
    { label: 'Text Boxes', count: selection.textBoxIds.length }
  ].filter((part) => part.count > 0);

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-3">
        <p className="text-xs font-semibold text-[var(--text-primary)]">
          {totalCount} items selected
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {parts.map((part) => (
            <Badge key={part.label} variant="neutral">
              {part.count} {part.label}
            </Badge>
          ))}
        </div>
      </div>
    </div>
  );
};

type InspectorFooterKind = 'node' | 'zone' | 'connector' | 'textBox' | 'multi';

const resolveInspectorContent = (
  selection: SelectionState,
  activeView: DiagramView,
  items: readonly NodeItem[],
  colors: readonly DiagramColor[]
): { title: string; body: React.ReactNode; footerKind: InspectorFooterKind } | null => {
  const totalCount =
    selection.nodeIds.length +
    selection.zoneIds.length +
    selection.connectorIds.length +
    selection.textBoxIds.length;

  if (totalCount === 0) {
    return null;
  }

  if (totalCount > 1) {
    return {
      title: 'Multi-Selection',
      footerKind: 'multi',
      body: <MultiSelectionInspector selection={selection} totalCount={totalCount} />
    };
  }

  const singleNodeId = selection.nodeIds[0];
  if (singleNodeId) {
    const nodeItem = items.find((item) => item.id === singleNodeId);
    const viewNode = activeView.items.find((vi) => vi.id === singleNodeId);
    if (!nodeItem || !viewNode) return null;
    return {
      title: 'Node Properties',
      footerKind: 'node',
      body: (
        <NodeInspector
          key={nodeItem.id}
          viewId={activeView.id}
          nodeItem={nodeItem}
          viewNode={viewNode}
        />
      )
    };
  }

  const singleZoneId = selection.zoneIds[0];
  if (singleZoneId) {
    const zone = activeView.zones.find((z) => z.id === singleZoneId);
    if (!zone) return null;
    return {
      title: 'Zone Properties',
      footerKind: 'zone',
      body: <ZoneInspector key={zone.id} viewId={activeView.id} zone={zone} colors={colors} />
    };
  }

  const singleConnId = selection.connectorIds[0];
  if (singleConnId) {
    const connector = activeView.connectors.find((c) => c.id === singleConnId);
    if (!connector) return null;
    return {
      title: 'Connector Properties',
      footerKind: 'connector',
      body: (
        <ConnectorInspector
          key={connector.id}
          viewId={activeView.id}
          connector={connector}
          colors={colors}
        />
      )
    };
  }

  const singleTextBoxId = selection.textBoxIds[0];
  if (singleTextBoxId) {
    const textBox = activeView.textBoxes.find((tb) => tb.id === singleTextBoxId);
    if (!textBox) return null;
    return {
      title: 'Text Box Properties',
      footerKind: 'textBox',
      body: <TextBoxInspector key={textBox.id} viewId={activeView.id} textBox={textBox} />
    };
  }

  return null;
};

/**
 * Floating contextual top-right inspector panel with a header deselect control and a sticky
 * action footer; completely hidden when nothing is selected.
 */
export const RightInspector = () => {
  const selection = useEditorStore((s) => s.selection);
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const duplicateSelection = useEditorStore((s) => s.duplicateSelection);
  const deleteSelection = useEditorStore((s) => s.deleteSelection);
  const clearSelection = useEditorStore((s) => s.clearSelection);

  const activeView = document.views.find((v) => v.id === activeViewId) ?? document.views[0];
  if (!activeView) {
    return null;
  }

  const resolved = resolveInspectorContent(selection, activeView, document.items, document.colors);

  if (!resolved) {
    return null;
  }

  let footerContent: React.ReactNode;
  switch (resolved.footerKind) {
    case 'node':
      footerContent = (
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" className="flex-1" onClick={duplicateSelection}>
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </Button>
          <Button variant="danger" size="sm" className="flex-1" onClick={deleteSelection}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </Button>
        </div>
      );
      break;
    case 'zone':
      footerContent = (
        <Button variant="danger" size="sm" className="w-full" onClick={deleteSelection}>
          <Trash2 className="h-3.5 w-3.5" />
          Delete Zone
        </Button>
      );
      break;
    case 'connector':
      footerContent = (
        <Button variant="danger" size="sm" className="w-full" onClick={deleteSelection}>
          <Trash2 className="h-3.5 w-3.5" />
          Delete Connector
        </Button>
      );
      break;
    case 'textBox':
      footerContent = (
        <Button variant="danger" size="sm" className="w-full" onClick={deleteSelection}>
          <Trash2 className="h-3.5 w-3.5" />
          Delete Text Box
        </Button>
      );
      break;
    case 'multi':
      footerContent = (
        <div className="flex flex-col gap-2">
          <Button variant="secondary" size="sm" className="w-full" onClick={duplicateSelection}>
            <Copy className="h-3.5 w-3.5" />
            Duplicate Selection
          </Button>
          <Button variant="danger" size="sm" className="w-full" onClick={deleteSelection}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete Selection
          </Button>
        </div>
      );
      break;
  }

  return (
    <aside
      aria-label="Selection inspector"
      className={cn(
        'fixed right-3 top-3 z-30 flex max-h-[calc(100vh-80px)] w-[252px] max-w-[calc(100vw-24px)] flex-col lg:w-[276px]',
        FLOATING_SURFACE_CLASS
      )}
    >
      <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5">
        <h2 className="truncate text-xs font-semibold tracking-wide text-[var(--text-primary)]">
          {resolved.title}
        </h2>
        <button
          type="button"
          onClick={clearSelection}
          aria-label="Clear selection"
          title="Deselect (Esc)"
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)]',
            'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
          )}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">{resolved.body}</div>
      <footer
        data-testid="inspector-footer"
        className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2.5"
      >
        {footerContent}
      </footer>
    </aside>
  );
};
