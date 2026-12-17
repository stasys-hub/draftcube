import { type DiagramView, getChildViews, getViewBreadcrumbs } from '@draftcube/core';
import {
  ArrowUpLeft,
  Box,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerDownRight,
  Layers,
  Play,
  Plus,
  Trash2,
  ZoomIn
} from 'lucide-react';
import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FLOATING_SURFACE_CLASS, Tooltip, TooltipProvider } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

const resolveLeftOffsetClass = (sidebarCollapsed: boolean): string =>
  sidebarCollapsed ? 'left-[216px] sm:left-[252px]' : 'left-[276px] lg:left-[300px]';

const HOVER_OPEN_DELAY_MS = 160;
const HOVER_CLOSE_DELAY_MS = 180;
const POPOVER_WIDTH_PX = 256;
const MAX_TREE_DEPTH = 6;

interface PopoverState {
  anchorViewId: string;
  left: number;
  top: number;
  pinned: boolean;
}

interface SubViewTreeEntry {
  view: DiagramView;
  depth: number;
  linkedNodeId?: string;
  sourceLabel?: string;
  sourceKind?: 'node' | 'zone';
}

const collectSubViewEntries = (
  views: readonly DiagramView[],
  itemNameById: ReadonlyMap<string, string>,
  parentViewId: string,
  depth = 0,
  visited = new Set<string>([parentViewId])
): SubViewTreeEntry[] => {
  if (depth >= MAX_TREE_DEPTH) return [];
  const parentView = views.find((v) => v.id === parentViewId);
  const children = getChildViews(views, parentViewId);
  const entries: SubViewTreeEntry[] = [];

  for (const child of children) {
    if (visited.has(child.id)) continue;
    visited.add(child.id);

    let linkedNodeId: string | undefined;
    let sourceLabel: string | undefined;
    let sourceKind: 'node' | 'zone' | undefined;

    if (parentView) {
      const linkedNode = parentView.items.find((vi) => vi.linkedViewId === child.id);
      if (linkedNode) {
        linkedNodeId = linkedNode.id;
        sourceLabel = itemNameById.get(linkedNode.id) ?? linkedNode.id;
        sourceKind = 'node';
      } else {
        const linkedZone = parentView.zones.find((z) => z.linkedViewId === child.id);
        if (linkedZone) {
          sourceLabel = linkedZone.label?.trim() || 'Zone';
          sourceKind = 'zone';
        }
      }
    }

    entries.push({
      view: child,
      depth,
      ...(linkedNodeId !== undefined ? { linkedNodeId } : {}),
      ...(sourceLabel !== undefined ? { sourceLabel } : {}),
      ...(sourceKind !== undefined ? { sourceKind } : {})
    });

    entries.push(...collectSubViewEntries(views, itemNameById, child.id, depth + 1, visited));
  }

  return entries;
};

/**
 * Floating top-left multi-view tab bar dynamically offset away from the unified
 * left workspace panel and right selection inspector (ADR-0009), with hierarchical
 * drill-down breadcrumbs and hover/click sub-view jump menus (ADR-0013).
 */
export const ViewTabsBar = () => {
  const views = useEditorStore((s) => s.document.views);
  const items = useEditorStore((s) => s.document.items);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const sidebarCollapsed = useEditorStore((s) => s.settings.sidebarCollapsed);
  const selection = useEditorStore((s) => s.selection);

  const setActiveView = useEditorStore((s) => s.setActiveView);
  const createView = useEditorStore((s) => s.createView);
  const renameView = useEditorStore((s) => s.renameView);
  const deleteView = useEditorStore((s) => s.deleteView);
  const drillOutToParent = useEditorStore((s) => s.drillOutToParent);
  const setHoveredNodeId = useEditorStore((s) => s.setHoveredNodeId);
  const enterPresentation = useEditorStore((s) => s.enterPresentation);

  const breadcrumbs = useMemo(() => getViewBreadcrumbs(views, activeViewId), [activeViewId, views]);
  const ancestors = useMemo(() => breadcrumbs.slice(0, -1), [breadcrumbs]);
  const activeView = views.find((v) => v.id === activeViewId) ?? views[0];
  const validParentId =
    activeView?.parentViewId && views.some((v) => v.id === activeView.parentViewId)
      ? activeView.parentViewId
      : undefined;
  const visibleLevelViews = useMemo(
    () => getChildViews(views, validParentId),
    [validParentId, views]
  );
  const childCountByViewId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const view of views) {
      if (view.parentViewId) {
        counts.set(view.parentViewId, (counts.get(view.parentViewId) ?? 0) + 1);
      }
    }
    return counts;
  }, [views]);
  const itemNameById = useMemo(
    () => new Map<string, string>(items.map((item) => [item.id, item.name])),
    [items]
  );

  const [editingViewId, setEditingViewId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [popover, setPopover] = useState<PopoverState | null>(null);

  const renameInputRef = useRef<HTMLInputElement>(null);
  const cancellingRef = useRef(false);
  const barContainerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hoverOpenTimerRef = useRef<number | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  const clearHoverTimers = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const closePopover = useCallback(() => {
    clearHoverTimers();
    setPopover(null);
    setHoveredNodeId(null);
  }, [clearHoverTimers, setHoveredNodeId]);

  useEffect(() => {
    return () => {
      clearHoverTimers();
    };
  }, [clearHoverTimers]);

  useEffect(() => {
    if (editingViewId) {
      closePopover();
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
    }
  }, [closePopover, editingViewId]);

  // Dismiss popover on outside click or Escape.
  useEffect(() => {
    if (!popover) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || barContainerRef.current?.contains(target)) {
        return;
      }
      closePopover();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePopover();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [closePopover, popover]);

  const computePopoverCoords = (anchorEl: HTMLElement): { left: number; top: number } => {
    const rect = anchorEl.getBoundingClientRect();
    const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const maxLeft = Math.max(12, viewportWidth - POPOVER_WIDTH_PX - 12);
    const left = Math.max(12, Math.min(rect.left, maxLeft));
    const top = (rect.bottom > 0 ? rect.bottom : 56) + 8;
    return { left, top };
  };

  const openPopoverFor = (anchorViewId: string, anchorEl: HTMLElement, pinned: boolean) => {
    clearHoverTimers();
    const { left, top } = computePopoverCoords(anchorEl);
    setPopover({ anchorViewId, left, top, pinned });
  };

  const scheduleHoverOpen = (anchorViewId: string, anchorEl: HTMLElement) => {
    if (editingViewId) return;
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (popover?.anchorViewId === anchorViewId) return;
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
    }
    hoverOpenTimerRef.current = window.setTimeout(() => {
      hoverOpenTimerRef.current = null;
      const { left, top } = computePopoverCoords(anchorEl);
      setPopover((prev) =>
        prev?.pinned && prev.anchorViewId === anchorViewId
          ? prev
          : { anchorViewId, left, top, pinned: false }
      );
    }, HOVER_OPEN_DELAY_MS);
  };

  const scheduleHoverClose = () => {
    if (hoverOpenTimerRef.current !== null) {
      window.clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
    }
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      setPopover((prev) => (prev && !prev.pinned ? null : prev));
      setHoveredNodeId(null);
    }, HOVER_CLOSE_DELAY_MS);
  };

  const popoverAnchorView = popover ? views.find((v) => v.id === popover.anchorViewId) : undefined;
  const popoverEntries = useMemo(() => {
    if (!popoverAnchorView) return [];
    return collectSubViewEntries(views, itemNameById, popoverAnchorView.id);
  }, [itemNameById, popoverAnchorView, views]);

  const startRename = (viewId: string, currentName: string) => {
    cancellingRef.current = false;
    setEditingViewId(viewId);
    setNameDraft(currentName);
  };

  const commitRename = (viewId: string, currentName: string) => {
    if (cancellingRef.current) {
      cancellingRef.current = false;
      setEditingViewId(null);
      return;
    }
    const trimmed = nameDraft.trim();
    if (trimmed.length > 0 && trimmed !== currentName) {
      renameView(viewId, trimmed);
    }
    setEditingViewId(null);
  };

  const handleRenameKeyDown = (
    event: React.KeyboardEvent<HTMLInputElement>,
    viewId: string,
    currentName: string
  ) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitRename(viewId, currentName);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      cancellingRef.current = true;
      setNameDraft(currentName);
      setEditingViewId(null);
    }
  };

  const hasInspector =
    selection.nodeIds.length > 0 ||
    selection.zoneIds.length > 0 ||
    selection.connectorIds.length > 0 ||
    selection.textBoxIds.length > 0;

  const canDelete = views.length > 1;
  const leftOffsetClass = resolveLeftOffsetClass(sidebarCollapsed);

  return (
    <TooltipProvider>
      <div
        className={cn(
          'pointer-events-none fixed top-3 z-30 flex items-center transition-[left,right] duration-200 ease-out',
          leftOffsetClass,
          hasInspector ? 'right-[272px] lg:right-[300px]' : 'right-3'
        )}
      >
        <div
          ref={barContainerRef}
          className={cn(
            'pointer-events-auto inline-flex h-11 max-w-full items-center gap-1 px-1.5',
            FLOATING_SURFACE_CLASS
          )}
        >
          {ancestors.length > 0 && (
            <>
              <Tooltip label="Zoom out to parent view (Alt+Up)" side="bottom">
                <button
                  type="button"
                  data-testid="view-zoom-out-btn"
                  onClick={() => {
                    closePopover();
                    drillOutToParent();
                  }}
                  aria-label="Zoom out to parent view"
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 text-xs font-medium text-[var(--text-primary)]',
                    'transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                  )}
                >
                  <ArrowUpLeft className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Zoom Out</span>
                </button>
              </Tooltip>

              <nav
                aria-label="View hierarchy breadcrumbs"
                data-testid="view-breadcrumbs"
                className="flex min-w-0 shrink items-center gap-0.5 overflow-hidden"
              >
                {ancestors.map((ancestor) => {
                  const ancestorChildren = childCountByViewId.get(ancestor.id) ?? 0;
                  return (
                    <div key={ancestor.id} className="flex min-w-0 items-center gap-0.5">
                      <button
                        type="button"
                        onMouseEnter={(event) => {
                          if (ancestorChildren > 0) {
                            scheduleHoverOpen(ancestor.id, event.currentTarget);
                          }
                        }}
                        onMouseLeave={() => {
                          if (ancestorChildren > 0) {
                            scheduleHoverClose();
                          }
                        }}
                        onClick={() => {
                          closePopover();
                          setActiveView(ancestor.id);
                        }}
                        title={`Return to ${ancestor.name}`}
                        className={cn(
                          'max-w-[116px] truncate rounded-lg px-1.5 py-1 text-xs font-medium text-[var(--text-muted)]',
                          'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                        )}
                      >
                        {ancestor.name}
                      </button>
                      <ChevronRight
                        aria-hidden="true"
                        className="h-3 w-3 shrink-0 text-[var(--text-muted)]/70"
                      />
                    </div>
                  );
                })}
              </nav>
            </>
          )}

          <div
            role="tablist"
            aria-label="Diagram views"
            className="flex min-w-0 items-center gap-1 overflow-x-auto"
          >
            {visibleLevelViews.map((view) => {
              const isActive = view.id === activeViewId;
              const isEditing = editingViewId === view.id;
              const childCount = childCountByViewId.get(view.id) ?? 0;
              const isPopoverOpenForView = popover?.anchorViewId === view.id;

              return (
                <div
                  key={view.id}
                  className={cn(
                    'group flex shrink-0 items-center gap-0.5 rounded-xl border transition-colors',
                    isActive
                      ? 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
                  )}
                >
                  {isEditing ? (
                    <input
                      ref={renameInputRef}
                      type="text"
                      aria-label={`Rename view ${view.name}`}
                      value={nameDraft}
                      onChange={(event) => setNameDraft(event.target.value)}
                      onBlur={() => commitRename(view.id, view.name)}
                      onKeyDown={(event) => handleRenameKeyDown(event, view.id, view.name)}
                      maxLength={80}
                      className={cn(
                        'h-7 w-28 rounded-lg border border-[var(--accent)] bg-[var(--surface-subtle)] px-2',
                        'text-xs font-medium text-[var(--text-primary)] focus:outline-none'
                      )}
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onMouseEnter={(event) => {
                          if (childCount > 0) {
                            const anchorEl =
                              event.currentTarget.parentElement ?? event.currentTarget;
                            scheduleHoverOpen(view.id, anchorEl);
                          }
                        }}
                        onMouseLeave={() => {
                          if (childCount > 0) {
                            scheduleHoverClose();
                          }
                        }}
                        onClick={() => {
                          closePopover();
                          setActiveView(view.id);
                        }}
                        onDoubleClick={() => {
                          if (isActive) {
                            startRename(view.id, view.name);
                          }
                        }}
                        title={isActive ? 'Double-click to rename view' : view.name}
                        className={cn(
                          'flex h-7 max-w-[148px] items-center truncate rounded-xl px-2.5 text-xs font-medium',
                          childCount > 0 && 'pr-1',
                          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                        )}
                      >
                        <span className="truncate">{view.name}</span>
                      </button>

                      {childCount > 0 && (
                        <button
                          type="button"
                          data-testid={`view-subviews-trigger-${view.id}`}
                          aria-label={`Show sub-views of ${view.name}`}
                          aria-haspopup="menu"
                          aria-expanded={isPopoverOpenForView}
                          onMouseEnter={(event) => {
                            const anchorEl =
                              event.currentTarget.parentElement ?? event.currentTarget;
                            scheduleHoverOpen(view.id, anchorEl);
                          }}
                          onMouseLeave={() => {
                            scheduleHoverClose();
                          }}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (isPopoverOpenForView && popover?.pinned) {
                              closePopover();
                            } else {
                              const anchorEl =
                                event.currentTarget.parentElement ?? event.currentTarget;
                              openPopoverFor(view.id, anchorEl, true);
                            }
                          }}
                          title={`${childCount} zoom-in detail ${childCount === 1 ? 'view' : 'views'} — click or hover to jump`}
                          className={cn(
                            'inline-flex h-5 shrink-0 items-center gap-0.5 rounded-md px-1 font-mono text-[10px] transition-colors cursor-pointer',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                            isPopoverOpenForView
                              ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                              : 'bg-[var(--surface-subtle)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                          )}
                        >
                          <CornerDownRight className="h-2.5 w-2.5" />
                          <span>{childCount}</span>
                          <ChevronDown
                            className={cn(
                              'h-2.5 w-2.5 transition-transform duration-150',
                              isPopoverOpenForView && 'rotate-180'
                            )}
                          />
                        </button>
                      )}
                    </>
                  )}

                  {!isEditing && (
                    <div
                      className={cn(
                        'items-center gap-0.5 pr-1',
                        isActive ? 'flex' : 'hidden group-hover:flex group-focus-within:flex'
                      )}
                    >
                      <Tooltip label="Duplicate view" side="bottom">
                        <button
                          type="button"
                          onClick={() => {
                            closePopover();
                            createView(undefined, view.id);
                          }}
                          aria-label={`Duplicate view ${view.name}`}
                          className={cn(
                            'flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)]',
                            'transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                          )}
                        >
                          <Copy className="h-3 w-3" />
                        </button>
                      </Tooltip>

                      {canDelete && (
                        <Tooltip label="Delete view" side="bottom">
                          <button
                            type="button"
                            onClick={() => {
                              closePopover();
                              deleteView(view.id);
                            }}
                            aria-label={`Delete view ${view.name}`}
                            className={cn(
                              'flex h-5 w-5 items-center justify-center rounded-md text-[var(--text-muted)]',
                              'transition-colors hover:bg-rose-500/15 hover:text-rose-400',
                              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                            )}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </Tooltip>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />

          <Tooltip label="Add view" side="bottom">
            <button
              type="button"
              onClick={() => {
                closePopover();
                if (validParentId) {
                  createView(undefined, undefined, validParentId);
                } else {
                  createView();
                }
              }}
              aria-label="Add view"
              className={cn(
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)]',
                'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
              )}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </Tooltip>

          <div aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-[var(--border-subtle)]" />

          <Tooltip label="Presentation mode (Shift+P)" side="bottom">
            <button
              type="button"
              onClick={() => {
                closePopover();
                enterPresentation();
              }}
              aria-label="Start presentation mode"
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-medium text-[var(--text-secondary)]',
                'transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
              )}
            >
              <Play className="h-3 w-3" />
              <span className="hidden lg:inline">Present</span>
            </button>
          </Tooltip>
        </div>
      </div>

      {popover && popoverAnchorView && popoverEntries.length > 0 && (
        <div
          ref={popoverRef}
          role="menu"
          aria-label={`Sub-views of ${popoverAnchorView.name}`}
          data-testid="view-subviews-popover"
          style={{ left: popover.left, top: popover.top, width: POPOVER_WIDTH_PX }}
          onMouseEnter={() => {
            if (hoverCloseTimerRef.current !== null) {
              window.clearTimeout(hoverCloseTimerRef.current);
              hoverCloseTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            if (!popover.pinned) {
              scheduleHoverClose();
            }
          }}
          className={cn('fixed z-40 p-1.5 draftcube-tab-enter', FLOATING_SURFACE_CLASS)}
        >
          {/* Invisible hover bridge so cursor travel from tab down to menu never flickers closed. */}
          <div aria-hidden="true" className="absolute -top-2.5 inset-x-0 h-2.5" />

          <div className="flex items-center justify-between px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            <span className="truncate">{`Inside ${popoverAnchorView.name}`}</span>
            <span className="font-mono">{popoverEntries.length}</span>
          </div>

          <div className="max-h-64 overflow-y-auto py-0.5">
            {popoverEntries.map((entry) => {
              const isCurrent = entry.view.id === activeViewId;
              const isDirectChildOfActive =
                entry.depth === 0 && popoverAnchorView.id === activeViewId;
              const subtitle = entry.sourceLabel
                ? `${entry.sourceKind === 'zone' ? 'Zone' : 'Node'}: ${entry.sourceLabel}`
                : `${entry.view.items.length} ${entry.view.items.length === 1 ? 'node' : 'nodes'}`;

              return (
                <button
                  key={entry.view.id}
                  type="button"
                  role="menuitem"
                  data-testid={`view-subview-item-${entry.view.id}`}
                  style={{ paddingLeft: 8 + entry.depth * 14 }}
                  onMouseEnter={() => {
                    if (isDirectChildOfActive && entry.linkedNodeId) {
                      setHoveredNodeId(entry.linkedNodeId);
                    }
                  }}
                  onMouseLeave={() => {
                    if (isDirectChildOfActive && entry.linkedNodeId) {
                      setHoveredNodeId(null);
                    }
                  }}
                  onClick={() => {
                    closePopover();
                    setActiveView(entry.view.id);
                  }}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-xl py-1.5 pr-2 text-left transition-colors cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                    isCurrent
                      ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                  )}
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--accent)]">
                    {entry.sourceKind === 'node' ? (
                      <Box className="h-3.5 w-3.5" />
                    ) : entry.sourceKind === 'zone' ? (
                      <Layers className="h-3.5 w-3.5" />
                    ) : (
                      <ZoomIn className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium">{entry.view.name}</span>
                    <span className="block truncate text-[10px] text-[var(--text-muted)]">
                      {subtitle}
                    </span>
                  </span>
                  {entry.depth > 0 && (
                    <CornerDownRight
                      aria-hidden="true"
                      className="h-3 w-3 shrink-0 text-[var(--text-muted)]"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
            <button
              type="button"
              role="menuitem"
              data-testid="view-subviews-add-btn"
              onClick={() => {
                const targetParentId = popoverAnchorView.id;
                closePopover();
                createView(undefined, undefined, targetParentId);
              }}
              className={cn(
                'flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-xs font-medium text-[var(--text-secondary)]',
                'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
              )}
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New sub-view</span>
            </button>
          </div>
        </div>
      )}
    </TooltipProvider>
  );
};
