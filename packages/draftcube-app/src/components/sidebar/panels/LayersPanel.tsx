import { ChevronDown, ChevronRight, Search, Trash2, X } from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Input } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';
import type { SelectionState } from '@/types/editor';

type LayerKind = keyof SelectionState;

interface LayerRow {
  id: string;
  label: string;
  meta: string;
}

interface LayerGroupProps {
  title: string;
  rows: readonly LayerRow[];
  totalCount: number;
  selectedIds: readonly string[];
  hoveredId?: string | null;
  onHoverChange?: (id: string | null) => void;
  onSelect: (id: string, event: React.MouseEvent<HTMLButtonElement>) => void;
  onRemove: (id: string) => void;
}

const LayerGroup = ({
  title,
  rows,
  totalCount,
  selectedIds,
  hoveredId,
  onHoverChange,
  onSelect,
  onRemove
}: LayerGroupProps) => {
  const [open, setOpen] = useState(true);
  const selectedSet = new Set(selectedIds);
  const countLabel =
    rows.length === totalCount ? String(rows.length) : `${rows.length}/${totalCount}`;

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={cn(
          'flex items-center justify-between rounded-lg px-2 py-1.5 text-xs font-medium',
          'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
          'transition-colors cursor-pointer'
        )}
      >
        <span className="flex items-center gap-1.5">
          {open ? (
            <ChevronDown className="h-3.5 w-3.5" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5" />
          )}
          <span>{title}</span>
        </span>
        <Badge variant="neutral" className="text-[10px]">
          {countLabel}
        </Badge>
      </button>

      {open &&
        (rows.length === 0 ? (
          <p className="px-6 py-1 text-[11px] text-[var(--text-muted)]">None</p>
        ) : (
          <ul className="flex flex-col gap-1 pl-2">
            {rows.map((row) => {
              const selected = selectedSet.has(row.id);
              const hovered = hoveredId === row.id;
              return (
                <li
                  key={row.id}
                  data-layer-id={row.id}
                  data-hovered={hovered ? 'true' : undefined}
                  onMouseEnter={onHoverChange ? () => onHoverChange(row.id) : undefined}
                  onMouseLeave={
                    onHoverChange
                      ? () => {
                          if (hovered) {
                            onHoverChange(null);
                          }
                        }
                      : undefined
                  }
                  className={cn(
                    'group flex items-center gap-1 rounded-lg border px-2 py-1.5 transition-colors',
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : hovered
                        ? 'border-[var(--accent)]/50 bg-[var(--surface-hover)]'
                        : 'border-transparent bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]'
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={(event) => onSelect(row.id, event)}
                    onFocus={onHoverChange ? () => onHoverChange(row.id) : undefined}
                    onBlur={
                      onHoverChange
                        ? () => {
                            if (hovered) {
                              onHoverChange(null);
                            }
                          }
                        : undefined
                    }
                    className="min-w-0 flex-1 text-left focus:outline-none cursor-pointer"
                  >
                    <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {row.label}
                    </p>
                    <p className="truncate text-[10px] text-[var(--text-muted)]">{row.meta}</p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${row.label}`}
                    onClick={() => onRemove(row.id)}
                    className={cn(
                      'flex h-6 w-6 shrink-0 items-center justify-center rounded-md',
                      'text-[var(--text-muted)] opacity-0 transition-opacity transition-colors',
                      'group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
                      'hover:bg-rose-500/15 hover:text-rose-400',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                    )}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
    </div>
  );
};

const filterRows = (rows: readonly LayerRow[], normalizedQuery: string): LayerRow[] => {
  if (!normalizedQuery) return [...rows];
  return rows.filter(
    (row) =>
      row.label.toLowerCase().includes(normalizedQuery) ||
      row.meta.toLowerCase().includes(normalizedQuery) ||
      row.id.toLowerCase().includes(normalizedQuery)
  );
};

/**
 * Hierarchical element inspector for zones, nodes, connectors, and text boxes in the active view.
 * Supports quick filtering, live canvas hover highlighting for nodes, hover/focus-revealed delete
 * buttons, and Shift / Cmd / Ctrl multi-selection.
 */
export const LayersPanel = () => {
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const selection = useEditorStore((s) => s.selection);
  const hoveredNodeId = useEditorStore((s) => s.hoveredNodeId);
  const setSelection = useEditorStore((s) => s.setSelection);
  const setHoveredNodeId = useEditorStore((s) => s.setHoveredNodeId);
  const executeCommand = useEditorStore((s) => s.executeCommand);

  const [query, setQuery] = useState('');
  const lastAnchorRef = useRef<Partial<Record<LayerKind, string>>>({});
  const hoveredFromPanelRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (
        hoveredFromPanelRef.current &&
        useEditorStore.getState().hoveredNodeId === hoveredFromPanelRef.current
      ) {
        useEditorStore.getState().setHoveredNodeId(null);
      }
    };
  }, []);

  const handleNodeHoverChange = (id: string | null) => {
    hoveredFromPanelRef.current = id;
    setHoveredNodeId(id);
  };

  const activeView = document.views.find((v) => v.id === activeViewId) ?? document.views[0];
  const normalizedQuery = query.trim().toLowerCase();

  const { zoneRows, nodeRows, connectorRows, textBoxRows } = useMemo(() => {
    if (!activeView) {
      return { zoneRows: [], nodeRows: [], connectorRows: [], textBoxRows: [] };
    }
    const itemMap = new Map(document.items.map((item) => [item.id, item]));

    return {
      zoneRows: activeView.zones.map<LayerRow>((zone) => ({
        id: zone.id,
        label: zone.label?.trim() || zone.id,
        meta: `(${zone.from.x}, ${zone.from.y}) → (${zone.to.x}, ${zone.to.y})`
      })),
      nodeRows: activeView.items.map<LayerRow>((viewNode) => {
        const item = itemMap.get(viewNode.id);
        return {
          id: viewNode.id,
          label: item?.name ?? viewNode.id,
          meta: `Tile (${viewNode.tile.x}, ${viewNode.tile.y})`
        };
      }),
      connectorRows: activeView.connectors.map<LayerRow>((connector) => {
        const firstAnchor = connector.anchors[0];
        const lastAnchor = connector.anchors[connector.anchors.length - 1];
        const srcName = firstAnchor?.ref.item
          ? (itemMap.get(firstAnchor.ref.item)?.name ?? firstAnchor.ref.item)
          : 'Point';
        const dstName = lastAnchor?.ref.item
          ? (itemMap.get(lastAnchor.ref.item)?.name ?? lastAnchor.ref.item)
          : 'Point';
        return {
          id: connector.id,
          label: connector.description?.trim() || `${srcName} → ${dstName}`,
          meta: `${connector.style} · ${connector.direction}`
        };
      }),
      textBoxRows: activeView.textBoxes.map<LayerRow>((tb) => ({
        id: tb.id,
        label: tb.content,
        meta: `Tile (${tb.tile.x}, ${tb.tile.y}) · ${tb.fontSize}px`
      }))
    };
  }, [activeView, document.items]);

  if (!activeView) {
    return <p className="text-xs text-[var(--text-muted)]">No active view found.</p>;
  }

  const filteredZones = filterRows(zoneRows, normalizedQuery);
  const filteredNodes = filterRows(nodeRows, normalizedQuery);
  const filteredConnectors = filterRows(connectorRows, normalizedQuery);
  const filteredTextBoxes = filterRows(textBoxRows, normalizedQuery);
  const totalMatches =
    filteredZones.length +
    filteredNodes.length +
    filteredConnectors.length +
    filteredTextBoxes.length;

  const handleSelectRow = (
    kind: LayerKind,
    id: string,
    visibleRows: readonly LayerRow[],
    event: React.MouseEvent<HTMLButtonElement>
  ) => {
    const isToggle = event.metaKey || event.ctrlKey;
    const isRange = event.shiftKey;
    const currentKindIds = selection[kind];

    if (isRange) {
      const anchorId = lastAnchorRef.current[kind] ?? currentKindIds[currentKindIds.length - 1];
      const anchorIdx = anchorId ? visibleRows.findIndex((row) => row.id === anchorId) : -1;
      const targetIdx = visibleRows.findIndex((row) => row.id === id);

      if (anchorIdx !== -1 && targetIdx !== -1) {
        const start = Math.min(anchorIdx, targetIdx);
        const end = Math.max(anchorIdx, targetIdx);
        const rangeIds = visibleRows.slice(start, end + 1).map((row) => row.id);
        const merged = Array.from(new Set([...currentKindIds, ...rangeIds]));
        setSelection({ [kind]: merged });
        return;
      }

      const nextIds = currentKindIds.includes(id) ? currentKindIds : [...currentKindIds, id];
      lastAnchorRef.current[kind] = id;
      setSelection({ [kind]: nextIds });
      return;
    }

    if (isToggle) {
      const exists = currentKindIds.includes(id);
      const nextIds = exists
        ? currentKindIds.filter((existing) => existing !== id)
        : [...currentKindIds, id];
      lastAnchorRef.current[kind] = id;
      setSelection({ [kind]: nextIds });
      return;
    }

    lastAnchorRef.current[kind] = id;
    setSelection({
      nodeIds: kind === 'nodeIds' ? [id] : [],
      zoneIds: kind === 'zoneIds' ? [id] : [],
      connectorIds: kind === 'connectorIds' ? [id] : [],
      textBoxIds: kind === 'textBoxIds' ? [id] : []
    });
  };

  const viewId = activeView.id;

  return (
    <div className="flex flex-col gap-3">
      <div className="sticky top-0 z-10 -mx-3 -mt-3 border-b border-[var(--border-subtle)] bg-[var(--surface-rail)]/95 px-3 py-2.5 backdrop-blur-md">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <Input
            type="text"
            aria-label="Filter layers"
            placeholder="Filter layers..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="pl-8 pr-7"
          />
          {query.length > 0 && (
            <button
              type="button"
              aria-label="Clear layer filter"
              onClick={() => setQuery('')}
              className={cn(
                'absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md',
                'text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
              )}
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {normalizedQuery.length > 0 && totalMatches === 0 ? (
        <p className="py-6 text-center text-xs text-[var(--text-muted)]">
          No layers match &ldquo;{query.trim()}&rdquo;
        </p>
      ) : (
        <>
          {(!normalizedQuery || filteredZones.length > 0) && (
            <LayerGroup
              title="Zones"
              rows={filteredZones}
              totalCount={zoneRows.length}
              selectedIds={selection.zoneIds}
              onSelect={(id, event) => handleSelectRow('zoneIds', id, filteredZones, event)}
              onRemove={(id) => executeCommand({ type: 'removeElements', viewId, zoneIds: [id] })}
            />
          )}

          {(!normalizedQuery || filteredNodes.length > 0) && (
            <LayerGroup
              title="Nodes"
              rows={filteredNodes}
              totalCount={nodeRows.length}
              selectedIds={selection.nodeIds}
              hoveredId={hoveredNodeId}
              onHoverChange={handleNodeHoverChange}
              onSelect={(id, event) => handleSelectRow('nodeIds', id, filteredNodes, event)}
              onRemove={(id) => executeCommand({ type: 'removeElements', viewId, nodeIds: [id] })}
            />
          )}

          {(!normalizedQuery || filteredConnectors.length > 0) && (
            <LayerGroup
              title="Connectors"
              rows={filteredConnectors}
              totalCount={connectorRows.length}
              selectedIds={selection.connectorIds}
              onSelect={(id, event) =>
                handleSelectRow('connectorIds', id, filteredConnectors, event)
              }
              onRemove={(id) =>
                executeCommand({ type: 'removeElements', viewId, connectorIds: [id] })
              }
            />
          )}

          {(!normalizedQuery || filteredTextBoxes.length > 0) && (
            <LayerGroup
              title="Text Boxes"
              rows={filteredTextBoxes}
              totalCount={textBoxRows.length}
              selectedIds={selection.textBoxIds}
              onSelect={(id, event) => handleSelectRow('textBoxIds', id, filteredTextBoxes, event)}
              onRemove={(id) =>
                executeCommand({ type: 'removeElements', viewId, textBoxIds: [id] })
              }
            />
          )}
        </>
      )}
    </div>
  );
};
