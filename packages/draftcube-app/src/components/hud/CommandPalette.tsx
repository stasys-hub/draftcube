import { STARTER_TEMPLATES } from '@draftcube/core';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  ArrowDownUp,
  Bell,
  Box,
  Boxes,
  Clipboard,
  Copy,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  FolderKanban,
  FolderPlus,
  Grid3x3,
  HelpCircle,
  Layers,
  LayoutTemplate,
  Link2,
  type LucideIcon,
  PanelLeft,
  Play,
  PlusSquare,
  Save,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquareDashed,
  SunMoon
} from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Input, ModalDialog } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import {
  copyDiagramPngToClipboard,
  copyDiagramSvgToClipboard,
  exportDiagramJsonFile,
  exportDiagramPngFile,
  exportDiagramSvgFile
} from '@/services/exportService';
import { searchCatalogIcons } from '@/services/iconPacks';
import { copyShareLinkToClipboard } from '@/services/shareService';
import { useEditorStore } from '@/store/editorStore';

interface PaletteItem {
  id: string;
  category: 'Action' | 'Template' | 'Node' | 'Icon';
  label: string;
  subtitle?: string;
  icon: LucideIcon;
  run: () => void;
}

/**
 * Accessible Cmd/Ctrl+K command palette searching quick actions, starter templates,
 * canvas nodes, and icons.
 */
export const CommandPalette = () => {
  const open = useEditorStore((s) => s.commandPaletteOpen);
  const setOpen = useEditorStore((s) => s.setCommandPaletteOpen);
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const selection = useEditorStore((s) => s.selection);
  const settings = useEditorStore((s) => s.settings);

  const createNewDiagram = useEditorStore((s) => s.createNewDiagram);
  const applyTemplateToActiveView = useEditorStore((s) => s.applyTemplateToActiveView);
  const createFromTemplate = useEditorStore((s) => s.createFromTemplate);
  const createView = useEditorStore((s) => s.createView);
  const enterPresentation = useEditorStore((s) => s.enterPresentation);
  const saveCurrentDiagram = useEditorStore((s) => s.saveCurrentDiagram);
  const runAutoLayout = useEditorStore((s) => s.runAutoLayout);
  const wrapSelectionInZone = useEditorStore((s) => s.wrapSelectionInZone);
  const alignSelectedNodes = useEditorStore((s) => s.alignSelectedNodes);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const setLeftPanelTab = useEditorStore((s) => s.setLeftPanelTab);
  const setActiveModal = useEditorStore((s) => s.setActiveModal);
  const setValidationOpen = useEditorStore((s) => s.setValidationOpen);
  const toggleSidebar = useEditorStore((s) => s.toggleSidebar);
  const setSelection = useEditorStore((s) => s.setSelection);
  const setActiveIconId = useEditorStore((s) => s.setActiveIconId);
  const setTool = useEditorStore((s) => s.setTool);
  const setServerState = useEditorStore((s) => s.setServerState);

  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      const timer = setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const normalized = query.trim().toLowerCase();
    const exportOptions = {
      viewId: activeViewId,
      theme: settings.theme,
      showGrid: settings.showGrid,
      projectFlatIcons: settings.projectFlatIcons,
      showNodeDescriptions: settings.showNodeDescriptions
    };

    const selectionActions: PaletteItem[] = [];
    if (selection.nodeIds.length > 0) {
      selectionActions.push({
        id: 'action:wrap-selection-zone',
        category: 'Action',
        label: 'Wrap Selection in Zone',
        subtitle: `Group ${selection.nodeIds.length} selected node(s) in a bounding zone`,
        icon: SquareDashed,
        run: () => {
          wrapSelectionInZone();
        }
      });
    }
    if (selection.nodeIds.length >= 2) {
      selectionActions.push(
        {
          id: 'action:align-iso-x',
          category: 'Action',
          label: 'Align Selected Nodes (Iso X)',
          subtitle: 'Align selected nodes along the isometric X axis',
          icon: AlignCenterHorizontal,
          run: () => alignSelectedNodes('x')
        },
        {
          id: 'action:align-iso-y',
          category: 'Action',
          label: 'Align Selected Nodes (Iso Y)',
          subtitle: 'Align selected nodes along the isometric Y axis',
          icon: AlignCenterVertical,
          run: () => alignSelectedNodes('y')
        }
      );
    }

    const allActions: PaletteItem[] = [
      {
        id: 'action:new',
        category: 'Action',
        label: 'New Diagram',
        subtitle: 'Create an empty workspace',
        icon: FolderPlus,
        run: () => void createNewDiagram()
      },
      {
        id: 'action:new-view',
        category: 'Action',
        label: 'New View',
        subtitle: 'Add a new view tab to this diagram',
        icon: PlusSquare,
        run: () => {
          createView();
        }
      },
      {
        id: 'action:present',
        category: 'Action',
        label: 'Start Presentation Mode',
        subtitle: 'Full-screen step-through across views (Shift+P)',
        icon: Play,
        run: () => {
          enterPresentation();
        }
      },
      {
        id: 'action:save',
        category: 'Action',
        label: 'Save Diagram',
        subtitle: 'Persist current diagram',
        icon: Save,
        run: () => void saveCurrentDiagram()
      },
      ...selectionActions,
      {
        id: 'action:layout-layered',
        category: 'Action',
        label: 'Auto-Layout: Layered Flow',
        subtitle: 'Arrange connected nodes by tier',
        icon: Sparkles,
        run: () => runAutoLayout('layered')
      },
      {
        id: 'action:layout-zone',
        category: 'Action',
        label: 'Auto-Layout: Zone-Grouped',
        subtitle: 'Cluster nodes inside zones',
        icon: Sparkles,
        run: () => runAutoLayout('zone-grouped')
      },
      {
        id: 'action:layout-grid',
        category: 'Action',
        label: 'Auto-Layout: Compact Grid',
        subtitle: 'Arrange nodes into an isometric grid',
        icon: Sparkles,
        run: () => runAutoLayout('grid')
      },
      {
        id: 'action:copy-share-link',
        category: 'Action',
        label: 'Copy Share Link',
        subtitle: 'Copy stateless URL snapshot link to clipboard',
        icon: Link2,
        run: () => {
          void copyShareLinkToClipboard(document).catch((error) => {
            setServerState({
              lastError:
                error instanceof Error ? error.message : 'Failed to copy share link to clipboard.'
            });
          });
        }
      },
      {
        id: 'action:copy-svg',
        category: 'Action',
        label: 'Copy SVG to Clipboard',
        subtitle: 'Copy vector SVG markup to clipboard',
        icon: Copy,
        run: () => {
          void copyDiagramSvgToClipboard(document, exportOptions).catch((error) => {
            setServerState({
              lastError: error instanceof Error ? error.message : 'Failed to copy SVG to clipboard.'
            });
          });
        }
      },
      {
        id: 'action:copy-png',
        category: 'Action',
        label: 'Copy PNG to Clipboard',
        subtitle: 'Copy high-DPI (2x) PNG image to clipboard',
        icon: Clipboard,
        run: () => {
          void copyDiagramPngToClipboard(document, { ...exportOptions, scale: 2 }).catch(
            (error) => {
              setServerState({
                lastError:
                  error instanceof Error ? error.message : 'Failed to copy PNG to clipboard.'
              });
            }
          );
        }
      },
      {
        id: 'action:export-svg',
        category: 'Action',
        label: 'Export SVG',
        subtitle: 'Download vector diagram',
        icon: FileCode2,
        run: () => exportDiagramSvgFile(document, exportOptions)
      },
      {
        id: 'action:export-png',
        category: 'Action',
        label: 'Export PNG (2x)',
        subtitle: 'Download high-DPI raster image',
        icon: FileImage,
        run: () =>
          void exportDiagramPngFile(document, {
            ...exportOptions,
            scale: 2
          })
      },
      {
        id: 'action:export-json',
        category: 'Action',
        label: 'Export JSON v2',
        subtitle: 'Download portable v2 schema JSON',
        icon: FileJson,
        run: () => exportDiagramJsonFile(document)
      },
      {
        id: 'action:toggle-theme',
        category: 'Action',
        label: `Switch to ${settings.theme === 'dark' ? 'Light' : 'Dark'} Theme`,
        subtitle: 'Toggle UI & canvas color scheme',
        icon: SunMoon,
        run: () => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })
      },
      {
        id: 'action:toggle-grid',
        category: 'Action',
        label: `${settings.showGrid ? 'Hide' : 'Show'} Isometric Grid`,
        subtitle: 'Toggle background tile guidelines',
        icon: Grid3x3,
        run: () => updateSettings({ showGrid: !settings.showGrid })
      },
      {
        id: 'action:toggle-flat-projection',
        category: 'Action',
        label: `${settings.projectFlatIcons ? 'Disable' : 'Enable'} 2.5D Flat Icon Projection`,
        subtitle: 'Toggle isometric tile projection for 2D logos',
        icon: Boxes,
        run: () => updateSettings({ projectFlatIcons: !settings.projectFlatIcons })
      },
      {
        id: 'action:toggle-node-descriptions',
        category: 'Action',
        label: `${settings.showNodeDescriptions ? 'Hide' : 'Show'} Node Descriptions`,
        subtitle: 'Toggle descriptions under node titles',
        icon: FileText,
        run: () => updateSettings({ showNodeDescriptions: !settings.showNodeDescriptions })
      },
      {
        id: 'action:panel-icons',
        category: 'Action',
        label: 'Open Icons & Assets',
        subtitle: 'Switch left workspace panel to Icons tab',
        icon: Boxes,
        run: () => setLeftPanelTab('icons')
      },
      {
        id: 'action:panel-layers',
        category: 'Action',
        label: 'Open Layers',
        subtitle: 'Switch left workspace panel to Layers tab',
        icon: Layers,
        run: () => setLeftPanelTab('layers')
      },
      {
        id: 'action:panel-ai',
        category: 'Action',
        label: 'Open Auto-Layout & AI',
        subtitle: 'Switch left workspace panel to AI tab',
        icon: Sparkles,
        run: () => setLeftPanelTab('ai')
      },
      {
        id: 'action:toggle-sidebar',
        category: 'Action',
        label: `${settings.sidebarCollapsed ? 'Expand' : 'Collapse'} Workspace Panel`,
        subtitle: 'Toggle left workspace panel (⌘\\)',
        icon: PanelLeft,
        run: () => toggleSidebar()
      },
      {
        id: 'action:open-diagrams',
        category: 'Action',
        label: 'Diagrams & Templates',
        subtitle: 'Switch saved diagrams or apply starter templates',
        icon: FolderKanban,
        run: () => setActiveModal('diagrams')
      },
      {
        id: 'action:open-io',
        category: 'Action',
        label: 'Import / Export',
        subtitle: 'Open SVG, PNG, and JSON import/export dialog',
        icon: ArrowDownUp,
        run: () => setActiveModal('io')
      },
      {
        id: 'action:open-validation',
        category: 'Action',
        label: 'Validation Diagnostics',
        subtitle: 'Inspect live diagram errors and warnings',
        icon: Bell,
        run: () => setValidationOpen(true)
      },
      {
        id: 'action:open-settings',
        category: 'Action',
        label: 'Workspace Settings',
        subtitle: 'Configure theme, grid, projection, and drag behavior',
        icon: SlidersHorizontal,
        run: () => setActiveModal('settings')
      },
      {
        id: 'action:shortcuts',
        category: 'Action',
        label: 'Keyboard Shortcuts',
        subtitle: 'View shortcut cheat sheet',
        icon: HelpCircle,
        run: () => setActiveModal('shortcuts')
      }
    ];

    const templateEntries: PaletteItem[] = STARTER_TEMPLATES.flatMap((template) => [
      {
        id: `template:apply:${template.id}`,
        category: 'Template' as const,
        label: `Apply Template to View: ${template.name}`,
        subtitle: `${template.category} · ${template.nodeCount} nodes, ${template.zoneCount} zones (fills current view)`,
        icon: LayoutTemplate,
        run: () => {
          applyTemplateToActiveView(template.id);
        }
      },
      {
        id: `template:new:${template.id}`,
        category: 'Template' as const,
        label: `New from Template: ${template.name}`,
        subtitle: `${template.category} · Create a new diagram (${template.nodeCount} nodes)`,
        icon: FolderPlus,
        run: () => {
          void createFromTemplate(template.id).catch(() => {
            // Store action surfaces server errors via lastError.
          });
        }
      }
    ]).filter(
      (entry) =>
        !normalized ||
        entry.label.toLowerCase().includes(normalized) ||
        (entry.subtitle?.toLowerCase().includes(normalized) ?? false)
    );

    const actions = allActions.filter(
      (item) =>
        !normalized ||
        item.label.toLowerCase().includes(normalized) ||
        (item.subtitle?.toLowerCase().includes(normalized) ?? false)
    );

    const activeView = document.views.find((v) => v.id === activeViewId) ?? document.views[0];
    const itemMap = new Map(document.items.map((item) => [item.id, item]));
    const nodeEntries: PaletteItem[] = (activeView?.items ?? [])
      .map((viewNode) => {
        const item = itemMap.get(viewNode.id);
        const name = item?.name ?? viewNode.id;
        return {
          id: `node:${viewNode.id}`,
          category: 'Node' as const,
          label: name,
          subtitle: `Select node at (${viewNode.tile.x}, ${viewNode.tile.y})`,
          icon: Box,
          run: () =>
            setSelection({
              nodeIds: [viewNode.id],
              zoneIds: [],
              connectorIds: [],
              textBoxIds: []
            })
        };
      })
      .filter(
        (entry) =>
          !normalized ||
          entry.label.toLowerCase().includes(normalized) ||
          entry.id.toLowerCase().includes(normalized)
      );

    const iconEntries: PaletteItem[] = searchCatalogIcons(query, document.customIcons)
      .slice(0, 12)
      .map((iconEntry) => ({
        id: `icon:${iconEntry.id}`,
        category: 'Icon' as const,
        label: iconEntry.name,
        subtitle: `Place ${iconEntry.category} icon`,
        icon: Boxes,
        run: () => {
          setActiveIconId(iconEntry.id);
          setTool('node');
        }
      }));

    return [...actions, ...templateEntries, ...nodeEntries, ...iconEntries];
  }, [
    query,
    document,
    activeViewId,
    selection.nodeIds.length,
    settings.theme,
    settings.showGrid,
    settings.projectFlatIcons,
    settings.showNodeDescriptions,
    settings.sidebarCollapsed,
    createNewDiagram,
    applyTemplateToActiveView,
    createFromTemplate,
    createView,
    enterPresentation,
    saveCurrentDiagram,
    runAutoLayout,
    wrapSelectionInZone,
    alignSelectedNodes,
    updateSettings,
    setLeftPanelTab,
    setActiveModal,
    setValidationOpen,
    toggleSidebar,
    setSelection,
    setActiveIconId,
    setTool,
    setServerState
  ]);

  const executeItem = (item: PaletteItem) => {
    setOpen(false);
    item.run();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (items.length === 0) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % items.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = items[activeIndex] ?? items[0];
      if (target) {
        executeItem(target);
      }
    }
  };

  return (
    <ModalDialog
      open={open}
      onOpenChange={setOpen}
      title="Command Palette"
      description="Quick actions, canvas nodes, and icons"
      className="p-3.5"
    >
      <div className="flex flex-col gap-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-[var(--text-muted)]" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder="Type a command, node name, or icon..."
            aria-label="Search commands"
            className="h-9 pl-8 text-xs"
          />
        </div>

        <div className="max-h-72 overflow-y-auto pr-0.5">
          {items.length === 0 ? (
            <p className="py-6 text-center text-xs text-[var(--text-muted)]">
              No matching commands, nodes, or icons.
            </p>
          ) : (
            <ul aria-label="Command results" className="flex flex-col gap-1">
              {items.map((item, idx) => {
                const Icon = item.icon;
                const active = idx === activeIndex;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => executeItem(item)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors cursor-pointer',
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]'
                          : 'hover:bg-[var(--surface-subtle)] text-[var(--text-secondary)]'
                      )}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                        <span className="min-w-0">
                          <span className="block truncate text-xs font-medium text-[var(--text-primary)]">
                            {item.label}
                          </span>
                          {item.subtitle && (
                            <span className="block truncate text-[11px] text-[var(--text-muted)]">
                              {item.subtitle}
                            </span>
                          )}
                        </span>
                      </span>
                      <Badge variant="neutral" className="shrink-0 text-[10px]">
                        {item.category}
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </ModalDialog>
  );
};
