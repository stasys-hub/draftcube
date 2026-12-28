import {
  ArrowDownUp,
  Bell,
  Boxes,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  ExternalLink,
  FolderKanban,
  HardDrive,
  HelpCircle,
  Layers,
  Link2,
  type LucideIcon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  X
} from 'lucide-react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { DraftcubeMark } from '@/components/ui/DraftcubeMark';
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  FLOATING_SURFACE_CLASS,
  Popover,
  PopoverContent,
  PopoverTrigger,
  SegmentedControl,
  Tooltip,
  TooltipProvider
} from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { copyShareLinkToClipboard } from '@/services/shareService';
import { useEditorStore } from '@/store/editorStore';
import type { SyncMode, WorkspacePanelTab } from '@/types/editor';
import { AiLayoutPanel } from './panels/AiLayoutPanel';
import { IconsPanel } from './panels/IconsPanel';
import { LayersPanel } from './panels/LayersPanel';
import { ValidationPanel } from './panels/ValidationPanel';

interface TabConfig {
  id: WorkspacePanelTab;
  label: string;
  icon: LucideIcon;
}

const PROJECT_GITHUB_URL = 'https://github.com/stasys-hub/draftcube';

const WORKSPACE_TABS: readonly TabConfig[] = [
  { id: 'icons', label: 'Icons', icon: Boxes },
  { id: 'layers', label: 'Layers', icon: Layers },
  { id: 'ai', label: 'AI', icon: Sparkles }
];

interface SyncVisualState {
  label: string;
  dotClass: string;
  icon: LucideIcon;
}

const SYNC_VISUAL_MAP: Record<SyncMode, SyncVisualState> = {
  'server-connected': {
    label: 'Server Live',
    dotClass: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]',
    icon: Cloud
  },
  'server-syncing': {
    label: 'Syncing...',
    dotClass: 'bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.75)]',
    icon: RefreshCw
  },
  'server-offline': {
    label: 'Offline',
    dotClass: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.75)]',
    icon: CloudOff
  },
  local: {
    label: 'Local',
    dotClass: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.7)]',
    icon: HardDrive
  }
};

const renderActiveTabContent = (tab: WorkspacePanelTab): React.ReactNode => {
  switch (tab) {
    case 'icons':
      return <IconsPanel />;
    case 'layers':
      return <LayersPanel />;
    case 'ai':
      return <AiLayoutPanel />;
  }
};

/**
 * Unified floating left workspace panel (ADR-0009) combining the Brand App Menu,
 * inline diagram title editing, segmented canvas-companion tabs (`Icons`, `Layers`, `AI`),
 * compact sync/save footer, and non-blocking validation popover.
 *
 * Collapses into a compact top-left floating header pill to free 100% of the left canvas edge.
 */
export const WorkspacePanel = () => {
  const title = useEditorStore((s) => s.document.title);
  const document = useEditorStore((s) => s.document);
  const revision = useEditorStore((s) => s.revision);
  const dirty = useEditorStore((s) => s.dirty);
  const lastSavedAt = useEditorStore((s) => s.lastSavedAt);
  const syncMode = useEditorStore((s) => s.syncMode);
  const leftPanelTab = useEditorStore((s) => s.leftPanelTab);
  const validationOpen = useEditorStore((s) => s.validationOpen);
  const validationIssues = useEditorStore((s) => s.validationIssues);
  const collapsed = useEditorStore((s) => s.settings.sidebarCollapsed);

  const executeCommand = useEditorStore((s) => s.executeCommand);
  const toggleSidebar = useEditorStore((s) => s.toggleSidebar);
  const setLeftPanelTab = useEditorStore((s) => s.setLeftPanelTab);
  const setActiveModal = useEditorStore((s) => s.setActiveModal);
  const setValidationOpen = useEditorStore((s) => s.setValidationOpen);
  const setCommandPaletteOpen = useEditorStore((s) => s.setCommandPaletteOpen);
  const setServerState = useEditorStore((s) => s.setServerState);
  const saveCurrentDiagram = useEditorStore((s) => s.saveCurrentDiagram);

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(title);
  const [recentlySaved, setRecentlySaved] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (lastSavedAt === null) {
      return undefined;
    }
    setRecentlySaved(true);
    const timer = setTimeout(() => setRecentlySaved(false), 1600);
    return () => clearTimeout(timer);
  }, [lastSavedAt]);

  useEffect(() => {
    if (!editingTitle) {
      setTitleDraft(title);
    }
  }, [title, editingTitle]);

  useEffect(() => {
    if (editingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [editingTitle]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed.length > 0 && trimmed !== title) {
      executeCommand({ type: 'setTitle', title: trimmed });
    } else {
      setTitleDraft(title);
    }
    setEditingTitle(false);
  };

  const handleTitleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitTitle();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setTitleDraft(title);
      setEditingTitle(false);
    }
  };

  const syncVisual = SYNC_VISUAL_MAP[syncMode];
  const SyncIcon = syncVisual.icon;
  const issueCount = validationIssues.length;
  const hasErrors = validationIssues.some((issue) => issue.severity === 'error');
  const ValidationIcon = issueCount === 0 ? CheckCircle2 : hasErrors ? ShieldAlert : Bell;

  const validationTriggerButton = (
    <button
      type="button"
      aria-label="Validation"
      aria-expanded={validationOpen}
      className={cn(
        'relative flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        validationOpen
          ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
          : issueCount === 0
            ? 'text-emerald-400/80 hover:bg-[var(--surface-subtle)] hover:text-emerald-400'
            : hasErrors
              ? 'text-rose-400 hover:bg-rose-500/15'
              : 'text-amber-400 hover:bg-amber-500/15'
      )}
    >
      <ValidationIcon className="h-3.5 w-3.5" />
      {issueCount > 0 && (
        <span
          className={cn(
            'absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-bold leading-none text-white',
            hasErrors ? 'bg-rose-500' : 'bg-amber-500'
          )}
        >
          {issueCount}
        </span>
      )}
    </button>
  );

  const validationPopoverContent = (
    <PopoverContent
      side={collapsed ? 'bottom' : 'right'}
      align={collapsed ? 'start' : 'end'}
      className="flex max-h-[60vh] w-[312px] flex-col p-0"
    >
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-2.5">
        <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
          Validation
        </h2>
        <button
          type="button"
          onClick={() => setValidationOpen(false)}
          aria-label="Close validation"
          className={cn(
            'flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-secondary)]',
            'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
          )}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <ValidationPanel />
      </div>
    </PopoverContent>
  );

  return (
    <TooltipProvider>
      <aside
        aria-label="Workspace panel"
        data-collapsed={collapsed ? 'true' : 'false'}
        className={cn(
          'fixed left-3 top-3 z-30 flex flex-col transition-[width] duration-200 ease-out',
          FLOATING_SURFACE_CLASS,
          collapsed
            ? 'w-[196px] sm:w-[228px]'
            : 'bottom-3 w-[256px] max-w-[calc(100vw-24px)] lg:w-[276px]'
        )}
      >
        {/* Header: Brand App Menu + inline-editable diagram title + collapse toggle */}
        <header className="flex h-11 shrink-0 items-center justify-between gap-1.5 px-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <DropdownMenu>
              <Tooltip label="Workspace menu" side="bottom">
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Workspace menu"
                    className={cn(
                      'flex h-7 shrink-0 items-center gap-1 rounded-lg px-1.5 text-[var(--text-primary)]',
                      'transition-colors hover:bg-[var(--surface-subtle)]',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                    )}
                  >
                    <DraftcubeMark className="h-5 w-5 shrink-0" />
                    <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
                  </button>
                </DropdownMenuTrigger>
              </Tooltip>

              <DropdownMenuContent align="start" sideOffset={10}>
                <DropdownMenuItem onSelect={() => setActiveModal('diagrams')}>
                  <FolderKanban className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Diagrams & Templates</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setActiveModal('io')}>
                  <ArrowDownUp className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Import / Export</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    void copyShareLinkToClipboard(document).catch((error) => {
                      setServerState({
                        lastError:
                          error instanceof Error
                            ? error.message
                            : 'Failed to copy share link to clipboard.'
                      });
                    });
                  }}
                >
                  <Link2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Copy Share Link</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void saveCurrentDiagram()}>
                  <Save className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Save Diagram</span>
                  {dirty && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                  <kbd className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                    ⌘S
                  </kbd>
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem onSelect={() => setCommandPaletteOpen(true)}>
                  <Search className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Command Palette</span>
                  <kbd className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                    ⌘K
                  </kbd>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setValidationOpen(true)}>
                  <ValidationIcon
                    className={cn(
                      'h-3.5 w-3.5',
                      issueCount === 0
                        ? 'text-emerald-400'
                        : hasErrors
                          ? 'text-rose-400'
                          : 'text-amber-400'
                    )}
                  />
                  <span className="flex-1">Validation</span>
                  {issueCount > 0 && (
                    <Badge variant={hasErrors ? 'danger' : 'neutral'} className="text-[10px]">
                      {issueCount}
                    </Badge>
                  )}
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem onSelect={() => setActiveModal('settings')}>
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Settings</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setActiveModal('shortcuts')}>
                  <HelpCircle className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                  <span className="flex-1">Keyboard Shortcuts</span>
                  <kbd className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                    ?
                  </kbd>
                </DropdownMenuItem>

                <DropdownMenuSeparator />

                <DropdownMenuItem asChild>
                  <a href={PROJECT_GITHUB_URL} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
                    <span className="flex-1">GitHub</span>
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {editingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                aria-label="Diagram title"
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={commitTitle}
                onKeyDown={handleTitleKeyDown}
                maxLength={200}
                className={cn(
                  'h-7 min-w-0 flex-1 rounded-lg border border-[var(--accent)] bg-[var(--surface-subtle)]',
                  'px-1.5 text-xs font-semibold text-[var(--text-primary)] focus:outline-none'
                )}
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingTitle(true)}
                title="Click to rename diagram"
                className={cn(
                  'group flex min-w-0 flex-1 items-center gap-1 rounded-lg px-1.5 py-1 text-left text-xs font-semibold',
                  'text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-subtle)] cursor-text'
                )}
              >
                <span className="truncate">{title}</span>
                <Pencil
                  aria-hidden="true"
                  className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100"
                />
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {collapsed && (
              <Popover open={validationOpen} onOpenChange={setValidationOpen}>
                {issueCount > 0 || validationOpen ? (
                  <Tooltip
                    label={
                      issueCount === 0
                        ? 'Diagram valid'
                        : `${issueCount} validation issue${issueCount === 1 ? '' : 's'}`
                    }
                    side="bottom"
                  >
                    <PopoverTrigger asChild>{validationTriggerButton}</PopoverTrigger>
                  </Tooltip>
                ) : (
                  <PopoverTrigger asChild>
                    <span className="sr-only" aria-hidden="true" />
                  </PopoverTrigger>
                )}
                {validationPopoverContent}
              </Popover>
            )}

            <Tooltip
              label={collapsed ? 'Expand workspace panel' : 'Collapse workspace panel'}
              shortcut="⌘\"
              side={collapsed ? 'bottom' : 'right'}
            >
              <button
                type="button"
                onClick={toggleSidebar}
                aria-label="Toggle workspace panel"
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)]',
                  'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                )}
              >
                {collapsed ? (
                  <PanelLeftOpen className="h-3.5 w-3.5" />
                ) : (
                  <PanelLeftClose className="h-3.5 w-3.5" />
                )}
              </button>
            </Tooltip>
          </div>
        </header>

        {!collapsed && (
          <>
            {/* Segmented canvas-companion tab bar */}
            <div className="px-2.5 pb-2.5">
              <SegmentedControl
                variant="tablist"
                ariaLabel="Workspace panels"
                value={leftPanelTab}
                onValueChange={setLeftPanelTab}
                options={WORKSPACE_TABS.map((tab) => {
                  const Icon = tab.icon;
                  return {
                    value: tab.id,
                    label: tab.label,
                    icon: <Icon className="h-3.5 w-3.5 shrink-0" />
                  };
                })}
              />
            </div>

            {/* Active canvas-companion body */}
            <div
              role="tabpanel"
              aria-label={`${WORKSPACE_TABS.find((t) => t.id === leftPanelTab)?.label ?? 'Workspace'} panel`}
              className="min-h-0 flex-1 overflow-y-auto border-t border-[var(--border-subtle)] p-3"
            >
              <div key={leftPanelTab} className="draftcube-tab-enter">
                {renderActiveTabContent(leftPanelTab)}
              </div>
            </div>

            {/* Compact footer: Sync status + Validation popover + Command Palette + Save */}
            <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-2.5 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[var(--surface-subtle)] text-[var(--text-secondary)]">
                  <SyncIcon className="h-3.5 w-3.5" />
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[var(--surface-rail)]',
                      syncVisual.dotClass
                    )}
                  />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-medium leading-tight text-[var(--text-primary)]">
                    {syncVisual.label}
                  </p>
                  <p className="flex items-center gap-1 text-[10px] leading-tight text-[var(--text-muted)]">
                    <span>rev #{revision}</span>
                    {dirty && (
                      <span className="inline-flex items-center gap-1 text-amber-400">
                        <span className="h-1 w-1 rounded-full bg-amber-400" />
                        Modified
                      </span>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                <Popover open={validationOpen} onOpenChange={setValidationOpen}>
                  <Tooltip
                    label={
                      issueCount === 0
                        ? 'Diagram valid'
                        : `${issueCount} validation issue${issueCount === 1 ? '' : 's'}`
                    }
                    side="top"
                  >
                    <PopoverTrigger asChild>{validationTriggerButton}</PopoverTrigger>
                  </Tooltip>
                  {validationPopoverContent}
                </Popover>

                <Tooltip label="Search & Commands" shortcut="⌘K" side="top">
                  <button
                    type="button"
                    onClick={() => setCommandPaletteOpen(true)}
                    aria-label="Search & Commands"
                    className={cn(
                      'flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)]',
                      'transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                    )}
                  >
                    <Search className="h-3.5 w-3.5" />
                  </button>
                </Tooltip>

                <Tooltip label={recentlySaved ? 'Saved' : 'Save diagram'} shortcut="⌘S" side="top">
                  <button
                    type="button"
                    onClick={() => void saveCurrentDiagram()}
                    aria-label="Save diagram"
                    className={cn(
                      'relative flex h-7 w-7 items-center justify-center rounded-lg transition-colors cursor-pointer',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                      recentlySaved
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : dirty
                          ? 'text-[var(--accent)] hover:bg-[var(--accent-soft)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
                    )}
                  >
                    {recentlySaved ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Save className="h-3.5 w-3.5" />
                    )}
                  </button>
                </Tooltip>
              </div>
            </footer>
          </>
        )}
      </aside>
    </TooltipProvider>
  );
};
