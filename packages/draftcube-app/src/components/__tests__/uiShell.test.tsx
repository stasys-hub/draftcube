import { createEmptyDiagram, type DiagramDocument, STARTER_TEMPLATES } from '@draftcube/core';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CommandPalette } from '@/components/hud/CommandPalette';
import { FloatingToolDock } from '@/components/hud/FloatingToolDock';
import { MultiSelectBar } from '@/components/hud/MultiSelectBar';
import { PresentationOverlay } from '@/components/hud/PresentationOverlay';
import { RightInspector } from '@/components/hud/RightInspector';
import { ViewTabsBar } from '@/components/hud/ViewTabsBar';
import { ZoomPill } from '@/components/hud/ZoomPill';
import { AiLayoutPanel, resolveMcpServerOrigin } from '@/components/sidebar/panels/AiLayoutPanel';
import { DiagramsPanel } from '@/components/sidebar/panels/DiagramsPanel';
import { ImportExportPanel } from '@/components/sidebar/panels/ImportExportPanel';
import { LayersPanel } from '@/components/sidebar/panels/LayersPanel';
import { SettingsPanel } from '@/components/sidebar/panels/SettingsPanel';
import { WorkspaceModals } from '@/components/sidebar/WorkspaceModals';
import { WorkspacePanel } from '@/components/sidebar/WorkspacePanel';
import * as exportService from '@/services/exportService';
import { useEditorStore } from '@/store/editorStore';

const buildSampleDocument = (): DiagramDocument => {
  const base = createEmptyDiagram('Payment Architecture', 'payment-arch');
  return {
    ...base,
    items: [
      {
        id: 'api-gw',
        name: 'API Gateway',
        icon: 'core:gateway',
        description: '**Edge** ingress'
      },
      {
        id: 'payments-db',
        name: 'Payments DB',
        icon: 'core:database'
      }
    ],
    views: [
      {
        id: 'main',
        name: 'Main',
        items: [
          { id: 'api-gw', tile: { x: 2, y: 4 } },
          { id: 'payments-db', tile: { x: 6, y: 4 } }
        ],
        zones: [
          {
            id: 'vpc-prod',
            from: { x: 0, y: 0 },
            to: { x: 8, y: 8 },
            color: 'blue',
            label: 'Production VPC'
          }
        ],
        connectors: [],
        textBoxes: []
      }
    ]
  };
};

describe('Wave 3 UI Shell', () => {
  const initialSnapshot = useEditorStore.getState();

  beforeEach(() => {
    useEditorStore.setState({
      ...initialSnapshot,
      diagramId: 'payment-arch',
      revision: 3,
      document: buildSampleDocument(),
      activeViewId: 'main',
      past: [],
      future: [],
      dirty: false,
      tool: 'select',
      activeIconId: 'core:server',
      selection: { nodeIds: [], zoneIds: [], connectorIds: [], textBoxIds: [] },
      viewport: { panX: 0, panY: 0, zoom: 1 },
      leftPanelTab: 'icons',
      activeModal: null,
      validationOpen: false,
      commandPaletteOpen: false,
      syncMode: 'local',
      validationIssues: [],
      settings: {
        theme: 'dark',
        showGrid: true,
        projectFlatIcons: true,
        showNodeDescriptions: true,
        emptyDragBehavior: 'marquee',
        wheelBehavior: 'auto',
        sidebarCollapsed: false
      }
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  describe('WorkspacePanel', () => {
    it('switches canvas tabs, edits diagram title, shows validation popover, and collapses to a header pill', () => {
      const executeCommand = vi.fn();
      const setCommandPaletteOpen = vi.fn();
      const setLeftPanelTab = vi.fn((tab) => useEditorStore.setState({ leftPanelTab: tab }));
      const setValidationOpen = vi.fn((open) => useEditorStore.setState({ validationOpen: open }));
      const toggleSidebar = vi.fn(() => {
        useEditorStore.setState((state) => ({
          settings: {
            ...state.settings,
            sidebarCollapsed: !state.settings.sidebarCollapsed
          }
        }));
      });

      useEditorStore.setState({
        executeCommand,
        setLeftPanelTab,
        setValidationOpen,
        setCommandPaletteOpen,
        toggleSidebar,
        dirty: true,
        syncMode: 'server-connected',
        validationIssues: [
          {
            code: 'UNKNOWN_ICON',
            severity: 'warning',
            message: 'Missing icon',
            elementId: 'api-gw'
          },
          { code: 'NODE_TILE_COLLISION', severity: 'error', message: 'Tile collision' }
        ]
      });

      render(<WorkspacePanel />);

      const panel = screen.getByLabelText('Workspace panel');
      expect(panel).toHaveAttribute('data-collapsed', 'false');
      expect(screen.getByText('Server Live')).toBeInTheDocument();
      expect(screen.getByText('rev #3')).toBeInTheDocument();
      expect(screen.getByText('Modified')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();

      // Inline title edit
      fireEvent.click(screen.getByRole('button', { name: 'Payment Architecture' }));
      const titleInput = screen.getByLabelText('Diagram title');
      fireEvent.change(titleInput, { target: { value: 'Core Platform v2' } });
      fireEvent.keyDown(titleInput, { key: 'Enter' });

      expect(executeCommand).toHaveBeenCalledWith({
        type: 'setTitle',
        title: 'Core Platform v2'
      });

      // Segmented tab switching inside the single unified panel
      const iconsTab = screen.getByRole('tab', { name: 'Icons' });
      const layersTab = screen.getByRole('tab', { name: 'Layers' });
      const aiTab = screen.getByRole('tab', { name: 'AI' });
      expect(iconsTab).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(layersTab);
      expect(setLeftPanelTab).toHaveBeenCalledWith('layers');
      expect(layersTab).toHaveAttribute('aria-selected', 'true');

      fireEvent.click(aiTab);
      expect(setLeftPanelTab).toHaveBeenCalledWith('ai');
      expect(aiTab).toHaveAttribute('aria-selected', 'true');

      // Non-blocking validation popover & command palette trigger
      fireEvent.click(screen.getByRole('button', { name: 'Validation' }));
      expect(setValidationOpen).toHaveBeenCalledWith(true);

      fireEvent.click(screen.getByRole('button', { name: 'Search & Commands' }));
      expect(setCommandPaletteOpen).toHaveBeenCalledWith(true);

      // Collapse to compact top-left floating header pill
      fireEvent.click(screen.getByRole('button', { name: 'Toggle workspace panel' }));
      expect(toggleSidebar).toHaveBeenCalledTimes(1);
      expect(screen.getByLabelText('Workspace panel')).toHaveAttribute('data-collapsed', 'true');
      expect(screen.queryByRole('tablist', { name: 'Workspace panels' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Workspace menu' })).toBeInTheDocument();
    });

    it('exposes the project GitHub link in the workspace menu', async () => {
      render(<WorkspacePanel />);

      const menuTrigger = screen.getByRole('button', { name: 'Workspace menu' });
      fireEvent.pointerDown(menuTrigger, { button: 0, ctrlKey: false });

      const githubItem = await screen.findByRole('menuitem', { name: 'GitHub' });
      expect(githubItem).toHaveAttribute('href', 'https://github.com/stasys-hub/draftcube');
      expect(githubItem).toHaveAttribute('target', '_blank');
      expect(githubItem).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('renders task-focused WorkspaceModals when activeModal is set', () => {
      useEditorStore.setState({ activeModal: 'settings' });
      render(<WorkspaceModals />);

      expect(screen.getByRole('dialog', { name: 'Workspace Settings' })).toBeInTheDocument();

      act(() => {
        useEditorStore.setState({ activeModal: 'io' });
      });
      expect(screen.getByRole('dialog', { name: 'Import / Export' })).toBeInTheDocument();

      act(() => {
        useEditorStore.setState({ activeModal: 'diagrams' });
      });
      expect(screen.getByRole('dialog', { name: 'Diagrams & Templates' })).toBeInTheDocument();
    });
  });

  describe('FloatingToolDock', () => {
    it('switches tools and respects Undo/Redo disabled states', () => {
      const setTool = vi.fn((nextTool) => useEditorStore.setState({ tool: nextTool }));
      const undo = vi.fn();
      const redo = vi.fn();

      useEditorStore.setState({ setTool, undo, redo, past: [], future: [] });

      render(<FloatingToolDock />);

      const selectBtn = screen.getByRole('button', { name: 'Select tool' });
      const nodeBtn = screen.getByRole('button', { name: 'Node tool' });
      const undoBtn = screen.getByRole('button', { name: 'Undo' });
      const redoBtn = screen.getByRole('button', { name: 'Redo' });

      expect(selectBtn).toHaveAttribute('aria-pressed', 'true');
      expect(undoBtn).toBeDisabled();
      expect(redoBtn).toBeDisabled();

      fireEvent.click(nodeBtn);
      expect(setTool).toHaveBeenCalledWith('node');
      expect(nodeBtn).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText(/Click a tile to place Server/i)).toBeInTheDocument();

      act(() => {
        useEditorStore.setState({
          past: [buildSampleDocument()],
          future: [buildSampleDocument()]
        });
      });

      expect(undoBtn).not.toBeDisabled();
      expect(redoBtn).not.toBeDisabled();

      fireEvent.click(undoBtn);
      fireEvent.click(redoBtn);
      expect(undo).toHaveBeenCalledTimes(1);
      expect(redo).toHaveBeenCalledTimes(1);
    });
  });

  describe('RightInspector', () => {
    it('stays hidden when nothing is selected and renders node controls when a node is selected', () => {
      const executeCommand = vi.fn();
      const deleteSelection = vi.fn();
      const duplicateSelection = vi.fn();

      useEditorStore.setState({
        executeCommand,
        deleteSelection,
        duplicateSelection,
        selection: { nodeIds: [], zoneIds: [], connectorIds: [], textBoxIds: [] }
      });

      const { container } = render(<RightInspector />);
      expect(container).toBeEmptyDOMElement();

      act(() => {
        useEditorStore.setState({
          selection: { nodeIds: ['api-gw'], zoneIds: [], connectorIds: [], textBoxIds: [] }
        });
      });

      expect(screen.getByLabelText('Selection inspector')).toBeInTheDocument();
      expect(screen.getByText('Node Properties')).toBeInTheDocument();

      const nameInput = screen.getByLabelText('Name') as HTMLInputElement;
      expect(nameInput.value).toBe('API Gateway');

      fireEvent.change(nameInput, { target: { value: 'Edge Gateway' } });
      fireEvent.keyDown(nameInput, { key: 'Enter' });

      expect(executeCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'upsertNode',
          id: 'api-gw',
          name: 'Edge Gateway'
        })
      );

      // Markdown preview sanitizes untrusted HTML
      const descInput = screen.getByLabelText('Node description');
      fireEvent.change(descInput, { target: { value: '**Safe**<script>alert(1)</script>' } });
      fireEvent.click(screen.getByRole('button', { name: 'Preview' }));

      const preview = screen.getByTestId('node-description-preview');
      expect(preview.innerHTML).toContain('<strong>Safe</strong>');
      expect(preview.innerHTML).not.toContain('<script>');

      fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));
      expect(duplicateSelection).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(deleteSelection).toHaveBeenCalledTimes(1);
    });

    it('adjusts node labelHeight via slider and resets it with Reset button', () => {
      useEditorStore.setState({
        selection: { nodeIds: ['api-gw'], zoneIds: [], connectorIds: [], textBoxIds: [] }
      });

      render(<RightInspector />);

      expect(screen.getByText('Default')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reset' })).not.toBeInTheDocument();

      const slider = screen.getByRole('slider', { name: 'Label height' }) as HTMLInputElement;
      expect(slider.value).toBe('0');

      fireEvent.change(slider, { target: { value: '120' } });

      const updatedNode = useEditorStore
        .getState()
        .document.views[0]?.items.find((vi) => vi.id === 'api-gw');
      expect(updatedNode?.labelHeight).toBe(120);
      expect(screen.getByText('120px')).toBeInTheDocument();

      const resetBtn = screen.getByRole('button', { name: 'Reset' });
      fireEvent.click(resetBtn);

      const resetNode = useEditorStore
        .getState()
        .document.views[0]?.items.find((vi) => vi.id === 'api-gw');
      expect(resetNode?.labelHeight).toBeUndefined();
      expect(screen.getByText('Default')).toBeInTheDocument();
    });

    it('renders multi-selection summary when multiple items are selected', () => {
      useEditorStore.setState({
        selection: {
          nodeIds: ['api-gw', 'payments-db'],
          zoneIds: ['vpc-prod'],
          connectorIds: [],
          textBoxIds: []
        }
      });

      render(<RightInspector />);
      expect(screen.getByText('3 items selected')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Duplicate Selection' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Delete Selection' })).toBeInTheDocument();
    });

    it('renders connector routing status, custom bend count, and clears waypoints on Reset Path', () => {
      act(() => {
        useEditorStore.getState().executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-gw-db',
          sourceItemId: 'api-gw',
          targetItemId: 'payments-db',
          waypoints: [
            { x: 3, y: 5 },
            { x: 5, y: 5 }
          ],
          style: 'DASHED',
          direction: 'BIDIRECTIONAL',
          color: 'emerald',
          description: 'SQL'
        });
        useEditorStore.setState({
          selection: { nodeIds: [], zoneIds: [], connectorIds: ['conn-gw-db'], textBoxIds: [] }
        });
      });

      render(<RightInspector />);

      expect(screen.getByText('Connector Properties')).toBeInTheDocument();
      expect(screen.getByText('Routing')).toBeInTheDocument();
      expect(screen.getByText('2 custom bends')).toBeInTheDocument();

      const resetBtn = screen.getByRole('button', { name: 'Reset Path' });
      fireEvent.click(resetBtn);

      const updatedConn = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-gw-db');
      expect(updatedConn?.anchors).toHaveLength(2);
      expect(updatedConn?.style).toBe('DASHED');
      expect(updatedConn?.direction).toBe('BIDIRECTIONAL');
      expect(updatedConn?.color).toBe('emerald');
      expect(updatedConn?.description).toBe('SQL');

      expect(screen.getByText('Auto-routed')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Reset Path' })).not.toBeInTheDocument();
    });

    it('adjusts connector labelPosition via slider and resets back to Center', () => {
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommand({
          type: 'connectNodes',
          viewId: 'main',
          id: 'conn-gw-db',
          sourceItemId: 'gw',
          targetItemId: 'db',
          description: 'SQL'
        });
        store.setSelection({
          nodeIds: [],
          zoneIds: [],
          connectorIds: ['conn-gw-db'],
          textBoxIds: []
        });
      });

      render(<RightInspector />);
      const slider = screen.getByRole('slider', { name: 'Connector label position' });
      expect(slider).toHaveValue('50');
      expect(screen.getByText('Center')).toBeInTheDocument();

      fireEvent.pointerDown(slider);
      fireEvent.change(slider, { target: { value: '25' } });
      fireEvent.pointerUp(slider);

      expect(screen.getByText('25%')).toBeInTheDocument();
      const updated = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-gw-db');
      expect(updated?.labelPosition).toBe(0.25);

      const resetBtn = screen.getByRole('button', { name: 'Reset' });
      fireEvent.click(resetBtn);
      expect(screen.getByText('Center')).toBeInTheDocument();
      const resetConn = useEditorStore
        .getState()
        .document.views[0]?.connectors.find((c) => c.id === 'conn-gw-db');
      expect(resetConn?.labelPosition).toBeUndefined();
    });

    it('adjusts node Icon Scale via slider, applies custom icon scale to all matching nodes, and resets cleanly', () => {
      const tinySvgUrl =
        'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=';
      act(() => {
        const store = useEditorStore.getState();
        store.executeCommands([
          {
            type: 'upsertCustomIcon',
            icon: {
              id: 'custom-k8s',
              name: 'K8s',
              url: tinySvgUrl,
              isIsometric: true,
              collection: 'custom'
            }
          },
          {
            type: 'upsertNode',
            viewId: 'main',
            id: 'gw',
            name: 'API Gateway',
            icon: 'custom-k8s',
            tile: { x: 1, y: 1 }
          },
          {
            type: 'upsertNode',
            viewId: 'main',
            id: 'db',
            name: 'Primary DB',
            icon: 'custom-k8s',
            tile: { x: 4, y: 2 }
          }
        ]);
        store.setSelection({
          nodeIds: ['gw'],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: []
        });
      });

      render(<RightInspector />);
      const scaleSlider = screen.getByRole('slider', { name: 'Icon scale' });
      expect(scaleSlider).toHaveValue('100');

      fireEvent.pointerDown(scaleSlider);
      fireEvent.change(scaleSlider, { target: { value: '140' } });
      fireEvent.pointerUp(scaleSlider);

      expect(screen.getByText('140%')).toBeInTheDocument();
      expect(
        useEditorStore.getState().document.views[0]?.items.find((n) => n.id === 'gw')?.iconScale
      ).toBe(1.4);

      // Apply to all moves the scale onto CustomIcon.scale and clears per-node overrides.
      const applyAllBtn = screen.getByRole('button', { name: 'Apply to all' });
      fireEvent.click(applyAllBtn);

      const stateAfterApply = useEditorStore.getState();
      expect(stateAfterApply.document.customIcons.find((i) => i.id === 'custom-k8s')?.scale).toBe(
        1.4
      );
      expect(
        stateAfterApply.document.views[0]?.items.find((n) => n.id === 'gw')?.iconScale
      ).toBeUndefined();
      expect(screen.queryByRole('button', { name: 'Apply to all' })).not.toBeInTheDocument();

      // Reset removes the custom icon baseline scale so effective scale returns to Default (100%).
      const resetButtons = screen.getAllByRole('button', { name: 'Reset' });
      const iconScaleResetBtn = resetButtons[resetButtons.length - 1] as HTMLElement;
      fireEvent.click(iconScaleResetBtn);
      expect(
        useEditorStore.getState().document.customIcons.find((i) => i.id === 'custom-k8s')?.scale
      ).toBeUndefined();
    });
  });

  describe('ZoomPill', () => {
    it('renders current zoom percentage and dispatches zoom actions', () => {
      const zoomAtScreenPoint = vi.fn();
      const zoomToFit = vi.fn();

      useEditorStore.setState({
        viewport: { panX: 0, panY: 0, zoom: 1.25 },
        zoomAtScreenPoint,
        zoomToFit
      });

      render(<ZoomPill />);

      expect(screen.getByText('125%')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
      expect(zoomAtScreenPoint).toHaveBeenCalledWith(
        1.4,
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number)
      );

      fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
      expect(zoomAtScreenPoint).toHaveBeenCalledWith(
        1.1,
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number)
      );

      fireEvent.click(screen.getByRole('button', { name: 'Reset zoom to 100%' }));
      expect(zoomAtScreenPoint).toHaveBeenCalledWith(
        1,
        expect.any(Number),
        expect.any(Number),
        expect.any(Number),
        expect.any(Number)
      );

      fireEvent.click(screen.getByRole('button', { name: 'Zoom to fit' }));
      expect(zoomToFit).toHaveBeenCalledWith(expect.any(Number), expect.any(Number));
    });
  });

  describe('ViewTabsBar', () => {
    it('renders views, creates, switches, renames, duplicates, and deletes views while guarding last view', () => {
      const setActiveView = vi.fn((viewId: string) =>
        useEditorStore.setState({ activeViewId: viewId })
      );
      const createView = vi.fn(() => 'view-2');
      const renameView = vi.fn();
      const deleteView = vi.fn();

      useEditorStore.setState({
        setActiveView,
        createView,
        renameView,
        deleteView
      });

      render(<ViewTabsBar />);

      expect(screen.getByRole('tablist', { name: 'Diagram views' })).toBeInTheDocument();
      const mainTab = screen.getByRole('tab', { name: 'Main' });
      expect(mainTab).toHaveAttribute('aria-selected', 'true');

      // Delete button stays hidden when only one view exists
      expect(screen.queryByRole('button', { name: 'Delete view Main' })).not.toBeInTheDocument();

      // Add view button
      fireEvent.click(screen.getByRole('button', { name: 'Add view' }));
      expect(createView).toHaveBeenCalledWith();

      // Populate two views to test switching, duplicating, renaming, and deleting
      act(() => {
        const baseDoc = buildSampleDocument();
        useEditorStore.setState({
          document: {
            ...baseDoc,
            views: [
              ...baseDoc.views,
              {
                id: 'view-2',
                name: 'Data Tier',
                items: [],
                zones: [],
                connectors: [],
                textBoxes: []
              }
            ]
          },
          activeViewId: 'main'
        });
      });

      const dataTab = screen.getByRole('tab', { name: 'Data Tier' });
      fireEvent.click(dataTab);
      expect(setActiveView).toHaveBeenCalledWith('view-2');

      // Rename active tab via double-click + Enter
      fireEvent.doubleClick(screen.getByRole('tab', { name: 'Data Tier' }));
      const renameInput = screen.getByLabelText('Rename view Data Tier');
      fireEvent.change(renameInput, { target: { value: 'Storage Layer' } });
      fireEvent.keyDown(renameInput, { key: 'Enter' });
      expect(renameView).toHaveBeenCalledWith('view-2', 'Storage Layer');

      // Duplicate active view
      fireEvent.click(screen.getByRole('button', { name: 'Duplicate view Data Tier' }));
      expect(createView).toHaveBeenCalledWith(undefined, 'view-2');

      // Delete active view when multiple views exist
      const deleteDataBtn = screen.getByRole('button', { name: 'Delete view Data Tier' });
      expect(deleteDataBtn).not.toBeDisabled();
      fireEvent.click(deleteDataBtn);
      expect(deleteView).toHaveBeenCalledWith('view-2');
    });
  });

  describe('MultiSelectBar', () => {
    it('stays hidden when < 2 nodes selected and triggers actions when 2+ nodes are selected', () => {
      const wrapSelectionInZone = vi.fn(() => 'zone-group-1');
      const alignSelectedNodes = vi.fn();
      const distributeSelectedNodes = vi.fn();
      const reorderSelection = vi.fn();
      const deleteSelection = vi.fn();

      useEditorStore.setState({
        wrapSelectionInZone,
        alignSelectedNodes,
        distributeSelectedNodes,
        reorderSelection,
        deleteSelection,
        selection: { nodeIds: ['api-gw'], zoneIds: [], connectorIds: [], textBoxIds: [] }
      });

      const { container } = render(<MultiSelectBar />);
      expect(container).toBeEmptyDOMElement();

      act(() => {
        useEditorStore.setState({
          selection: {
            nodeIds: ['api-gw', 'payments-db'],
            zoneIds: [],
            connectorIds: [],
            textBoxIds: []
          }
        });
      });

      expect(screen.getByRole('toolbar', { name: 'Multi-selection actions' })).toBeInTheDocument();
      expect(screen.getByText('2 selected')).toBeInTheDocument();

      // Distribute disabled when < 3 nodes
      expect(screen.getByRole('button', { name: 'Distribute X' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Distribute Y' })).toBeDisabled();

      fireEvent.click(screen.getByRole('button', { name: 'Wrap in Zone' }));
      expect(wrapSelectionInZone).toHaveBeenCalledTimes(1);

      fireEvent.click(screen.getByRole('button', { name: 'Align Iso X' }));
      expect(alignSelectedNodes).toHaveBeenCalledWith('x');

      fireEvent.click(screen.getByRole('button', { name: 'Align Iso Y' }));
      expect(alignSelectedNodes).toHaveBeenCalledWith('y');

      fireEvent.click(screen.getByRole('button', { name: 'Bring to Front' }));
      expect(reorderSelection).toHaveBeenCalledWith('front');

      fireEvent.click(screen.getByRole('button', { name: 'Send to Back' }));
      expect(reorderSelection).toHaveBeenCalledWith('back');

      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      expect(deleteSelection).toHaveBeenCalledTimes(1);

      // Enable distribute when 3+ nodes selected
      act(() => {
        useEditorStore.setState({
          selection: {
            nodeIds: ['api-gw', 'payments-db', 'worker-1'],
            zoneIds: [],
            connectorIds: [],
            textBoxIds: []
          }
        });
      });

      expect(screen.getByText('3 selected')).toBeInTheDocument();
      const distX = screen.getByRole('button', { name: 'Distribute X' });
      const distY = screen.getByRole('button', { name: 'Distribute Y' });
      expect(distX).not.toBeDisabled();
      expect(distY).not.toBeDisabled();

      fireEvent.click(distX);
      fireEvent.click(distY);
      expect(distributeSelectedNodes).toHaveBeenCalledWith('x');
      expect(distributeSelectedNodes).toHaveBeenCalledWith('y');
    });
  });

  describe('ImportExportPanel', () => {
    it('invokes clipboard copy helpers and displays inline feedback or errors', async () => {
      const copySvgSpy = vi
        .spyOn(exportService, 'copyDiagramSvgToClipboard')
        .mockResolvedValue('<svg />');
      const copyPngSpy = vi.spyOn(exportService, 'copyDiagramPngToClipboard').mockResolvedValue();

      render(<ImportExportPanel />);

      fireEvent.click(screen.getByRole('button', { name: 'Copy SVG' }));
      await waitFor(() => {
        expect(screen.getByText('Copied SVG')).toBeInTheDocument();
      });
      expect(copySvgSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Payment Architecture' }),
        expect.objectContaining({
          viewId: 'main',
          theme: 'dark',
          showGrid: true,
          projectFlatIcons: true,
          showNodeDescriptions: true
        })
      );

      fireEvent.click(screen.getByRole('button', { name: /Copy PNG/i }));
      await waitFor(() => {
        expect(screen.getByText('Copied PNG')).toBeInTheDocument();
      });
      expect(copyPngSpy).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Payment Architecture' }),
        expect.objectContaining({
          viewId: 'main',
          scale: 2
        })
      );

      copyPngSpy.mockRejectedValueOnce(new Error('Clipboard permission denied.'));
      fireEvent.click(screen.getByRole('button', { name: /Copied PNG/i }));
      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent('Clipboard permission denied.');
      });
    });
  });

  describe('DiagramsPanel', () => {
    it('renders all 4 starter templates, fills current active view on card click, and creates new diagram on secondary button click', async () => {
      const createFromTemplate = vi.fn().mockResolvedValue(undefined);
      useEditorStore.setState({ createFromTemplate });

      render(<DiagramsPanel />);

      expect(screen.getByText('Starter Templates')).toBeInTheDocument();
      for (const template of STARTER_TEMPLATES) {
        expect(screen.getByText(template.name)).toBeInTheDocument();
      }

      // Primary card click fills the active view without changing diagramId.
      const k8sCardBtn = screen.getByRole('button', { name: /^Kubernetes Cluster/i });
      fireEvent.click(k8sCardBtn);

      const afterApply = useEditorStore.getState();
      expect(afterApply.diagramId).toBe('payment-arch');
      expect(afterApply.document.views[0]?.items.length).toBeGreaterThan(5);
      expect(createFromTemplate).not.toHaveBeenCalled();

      // Secondary icon button explicitly creates a brand-new separate diagram.
      const newDiagramBtn = screen.getByRole('button', {
        name: 'New diagram from Kubernetes Cluster'
      });
      fireEvent.click(newDiagramBtn);

      await waitFor(() => {
        expect(createFromTemplate).toHaveBeenCalledWith('kubernetes-cluster');
      });
    });
  });

  describe('CommandPalette', () => {
    it('includes clipboard copy, view, selection alignment, and starter template commands', async () => {
      const createView = vi.fn(() => 'view-2');
      const wrapSelectionInZone = vi.fn(() => 'zone-1');
      const alignSelectedNodes = vi.fn();
      const applyTemplateToActiveView = vi.fn();
      const createFromTemplate = vi.fn().mockResolvedValue(undefined);

      useEditorStore.setState({
        commandPaletteOpen: true,
        selection: {
          nodeIds: ['api-gw', 'payments-db'],
          zoneIds: [],
          connectorIds: [],
          textBoxIds: []
        },
        createView,
        wrapSelectionInZone,
        alignSelectedNodes,
        applyTemplateToActiveView,
        createFromTemplate
      });

      render(<CommandPalette />);

      expect(screen.getByText('Copy SVG to Clipboard')).toBeInTheDocument();
      expect(screen.getByText('Copy PNG to Clipboard')).toBeInTheDocument();
      expect(screen.getByText('New View')).toBeInTheDocument();
      expect(screen.getByText('Wrap Selection in Zone')).toBeInTheDocument();
      expect(screen.getByText('Align Selected Nodes (Iso X)')).toBeInTheDocument();
      expect(screen.getByText('Align Selected Nodes (Iso Y)')).toBeInTheDocument();
      expect(screen.getByText('Apply Template to View: AI / RAG Agent Stack')).toBeInTheDocument();
      expect(screen.getByText('New from Template: AI / RAG Agent Stack')).toBeInTheDocument();

      fireEvent.click(screen.getByText('Apply Template to View: AI / RAG Agent Stack'));
      expect(applyTemplateToActiveView).toHaveBeenCalledWith('ai-rag-stack');
    });
  });

  describe('AiLayoutPanel', () => {
    it('resolves dynamic HTTP(S) origins and falls back to localhost:3000 otherwise', () => {
      expect(resolveMcpServerOrigin('http://localhost:3001')).toBe('http://localhost:3001');
      expect(resolveMcpServerOrigin('https://diagrams.example.com/')).toBe(
        'https://diagrams.example.com'
      );
      expect(resolveMcpServerOrigin('file://local')).toBe('http://localhost:3000');
      expect(resolveMcpServerOrigin('')).toBe('http://localhost:3000');
    });

    it('renders Streamable HTTP and Local stdio MCP config tabs with dynamic origin and copies the active snippet', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true
      });

      const expectedOrigin =
        window.location.origin && /^https?:\/\//i.test(window.location.origin)
          ? window.location.origin.replace(/\/+$/, '')
          : 'http://localhost:3000';
      expect(resolveMcpServerOrigin()).toBe(expectedOrigin);

      const { container } = render(<AiLayoutPanel />);

      const httpTab = screen.getByRole('tab', { name: 'Streamable HTTP' });
      const stdioTab = screen.getByRole('tab', { name: 'Local stdio' });

      expect(httpTab).toHaveAttribute('aria-selected', 'true');
      expect(stdioTab).toHaveAttribute('aria-selected', 'false');

      const snippetEl = container.querySelector('pre');
      expect(snippetEl?.textContent).toContain('"type": "streamable-http"');
      expect(snippetEl?.textContent).toContain(`${expectedOrigin}/mcp`);
      expect(snippetEl?.textContent).not.toContain('npx');
      expect(snippetEl?.textContent).not.toContain('@draftcube/mcp');

      expect(screen.getByText('18 semantic tools')).toBeInTheDocument();
      expect(screen.getByText('4 resources')).toBeInTheDocument();
      expect(screen.getByText('live WebSocket sync')).toBeInTheDocument();
      expect(screen.getByText('skills/draftcube-architect/SKILL.md')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Copy MCP configuration' }));
      await waitFor(() => {
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining(`${expectedOrigin}/mcp`));
      });

      fireEvent.click(stdioTab);
      expect(stdioTab).toHaveAttribute('aria-selected', 'true');
      expect(httpTab).toHaveAttribute('aria-selected', 'false');

      expect(snippetEl?.textContent).toContain('"command": "node"');
      expect(snippetEl?.textContent).toContain('packages/draftcube-mcp/dist/cli.js');
      expect(snippetEl?.textContent).toContain(`"DRAFTCUBE_SERVER_URL": "${expectedOrigin}"`);
      expect(snippetEl?.textContent).not.toContain('npx');
      expect(snippetEl?.textContent).not.toContain('@draftcube/mcp');

      fireEvent.click(screen.getByRole('button', { name: 'Copy MCP configuration' }));
      await waitFor(() => {
        expect(writeText).toHaveBeenLastCalledWith(
          expect.stringContaining('packages/draftcube-mcp/dist/cli.js')
        );
      });
    });
  });

  describe('ADR-0008 Connector animated flow toggle and PresentationOverlay', () => {
    it('toggles animated flow on a selected connector from RightInspector', () => {
      const baseDoc = buildSampleDocument();
      const firstView = baseDoc.views[0];
      if (!firstView) throw new Error('Expected main view');
      const docWithConn: DiagramDocument = {
        ...baseDoc,
        views: [
          {
            ...firstView,
            connectors: [
              {
                id: 'conn-1',
                anchors: [
                  { id: 'a1', ref: { item: 'api-gw' } },
                  { id: 'a2', ref: { item: 'payments-db' } }
                ],
                width: 10,
                style: 'SOLID',
                direction: 'FORWARD',
                description: 'SQL'
              }
            ]
          }
        ]
      };
      const executeCommand = vi.fn();
      useEditorStore.setState({
        document: docWithConn,
        executeCommand,
        selection: { nodeIds: [], zoneIds: [], connectorIds: ['conn-1'], textBoxIds: [] }
      });

      render(<RightInspector />);
      const toggle = screen.getByRole('switch', { name: 'Animated flow' });
      expect(toggle).toHaveAttribute('aria-checked', 'false');

      fireEvent.click(toggle);
      expect(executeCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'connectNodes',
          id: 'conn-1',
          animated: true
        })
      );
    });

    it('renders PresentationOverlay controls, steps through views, toggles reveal, and exits', () => {
      const baseDoc = buildSampleDocument();
      useEditorStore.setState({
        document: {
          ...baseDoc,
          views: [
            ...baseDoc.views,
            {
              id: 'view-2',
              name: 'Storage View',
              description: 'Persistence tier',
              items: [],
              zones: [],
              connectors: [],
              textBoxes: []
            }
          ]
        },
        activeViewId: 'main'
      });

      useEditorStore.getState().enterPresentation();
      render(<PresentationOverlay />);

      expect(screen.getByTestId('presentation-header')).toHaveTextContent('Main');
      expect(screen.getByTestId('presentation-step-counter')).toHaveTextContent('View 1/2');

      fireEvent.click(screen.getByRole('button', { name: 'Next slide' }));
      expect(useEditorStore.getState().activeViewId).toBe('view-2');
      expect(screen.getByTestId('presentation-header')).toHaveTextContent('Storage View');
      expect(screen.getByTestId('presentation-step-counter')).toHaveTextContent('View 2/2');

      fireEvent.click(screen.getByRole('button', { name: 'Toggle progressive reveal' }));
      expect(useEditorStore.getState().presentation.progressiveReveal).toBe(true);

      fireEvent.click(screen.getByRole('button', { name: 'Exit presentation mode' }));
      expect(useEditorStore.getState().presentation.active).toBe(false);
      expect(useEditorStore.getState().activeViewId).toBe('main');
    });
  });

  describe('Batch 2 UI/UX polish', () => {
    it('supports layer filtering, live node hover highlight, and Cmd/Shift multi-select in LayersPanel', () => {
      const baseDoc = buildSampleDocument();
      const firstView = baseDoc.views[0];
      if (!firstView) throw new Error('Expected view');
      useEditorStore.setState({
        document: {
          ...baseDoc,
          items: [
            ...baseDoc.items,
            { id: 'worker-1', name: 'Billing Worker', icon: 'core:worker' }
          ],
          views: [
            {
              ...firstView,
              items: [...firstView.items, { id: 'worker-1', tile: { x: 4, y: 2 } }]
            }
          ]
        }
      });

      render(<LayersPanel />);

      // Hovering a node row highlights it on the canvas via hoveredNodeId, and leave clears it.
      const apiRow = screen.getByText('API Gateway').closest('li');
      expect(apiRow).toBeTruthy();
      if (apiRow) {
        fireEvent.mouseEnter(apiRow);
        expect(useEditorStore.getState().hoveredNodeId).toBe('api-gw');
        fireEvent.mouseLeave(apiRow);
        expect(useEditorStore.getState().hoveredNodeId).toBeNull();
      }

      // Plain click selects one node; Cmd/Ctrl-click toggles another; Shift-click selects contiguous range.
      fireEvent.click(screen.getByRole('button', { name: /^API Gateway/ }));
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['api-gw']);

      fireEvent.click(screen.getByRole('button', { name: /^Billing Worker/ }), { metaKey: true });
      expect(useEditorStore.getState().selection.nodeIds).toEqual(['api-gw', 'worker-1']);

      fireEvent.click(screen.getByRole('button', { name: /^API Gateway/ }));
      fireEvent.click(screen.getByRole('button', { name: /^Billing Worker/ }), { shiftKey: true });
      expect(useEditorStore.getState().selection.nodeIds).toEqual([
        'api-gw',
        'payments-db',
        'worker-1'
      ]);

      // Quick filter narrows visible layers and clears cleanly.
      const filterInput = screen.getByLabelText('Filter layers');
      fireEvent.change(filterInput, { target: { value: 'Billing' } });
      expect(screen.getByText('Billing Worker')).toBeInTheDocument();
      expect(screen.queryByText('API Gateway')).not.toBeInTheDocument();

      fireEvent.change(filterInput, { target: { value: 'does-not-exist' } });
      expect(screen.getByText(/No layers match/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Clear layer filter' }));
      expect(screen.getByText('API Gateway')).toBeInTheDocument();
    });

    it('pins inspector actions in a sticky footer and clears selection from header button', () => {
      useEditorStore.setState({
        selection: { nodeIds: ['api-gw'], zoneIds: [], connectorIds: [], textBoxIds: [] }
      });

      render(<RightInspector />);
      const footer = screen.getByTestId('inspector-footer');
      expect(footer).toContainElement(screen.getByRole('button', { name: 'Duplicate' }));
      expect(footer).toContainElement(screen.getByRole('button', { name: 'Delete' }));

      fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
      expect(useEditorStore.getState().selection.nodeIds).toEqual([]);
      expect(screen.queryByLabelText('Selection inspector')).not.toBeInTheDocument();
    });

    it('detects and imports Compose manifests from the Infrastructure tab in ImportExportPanel', async () => {
      const onComplete = vi.fn();
      render(<ImportExportPanel onComplete={onComplete} />);

      fireEvent.click(screen.getByRole('tab', { name: 'Infrastructure' }));
      const textarea = screen.getByLabelText('Paste infrastructure manifest');
      fireEvent.change(textarea, {
        target: {
          value: `
services:
  gateway:
    image: nginx:alpine
    depends_on: [db]
  db:
    image: postgres:16
`
        }
      });

      expect(screen.getByText('Compose Spec (Docker / Podman)')).toBeInTheDocument();
      const preview = screen.getByTestId('infra-import-preview');
      expect(preview).toHaveTextContent('2 nodes');
      expect(preview).toHaveTextContent('1 links');

      fireEvent.click(screen.getByRole('button', { name: 'Import to View' }));

      await waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      const activeView = useEditorStore.getState().document.views[0];
      expect(activeView?.items).toHaveLength(2);
      expect(activeView?.connectors).toHaveLength(1);
    });

    it('supports Kubernetes ConfigMap/Secret toggle, New Diagram import, and Helm template error alert in ImportExportPanel', async () => {
      const onComplete = vi.fn();
      render(<ImportExportPanel onComplete={onComplete} />);

      fireEvent.click(screen.getByRole('tab', { name: 'Infrastructure' }));
      const textarea = screen.getByLabelText('Paste infrastructure manifest');

      // Unrendered Helm template shows actionable alert instead of preview.
      fireEvent.change(textarea, {
        target: {
          value: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: {{ .Release.Name }}\n'
        }
      });
      expect(screen.getByRole('alert')).toHaveTextContent(/helm template/i);
      expect(screen.queryByTestId('infra-import-preview')).not.toBeInTheDocument();

      // Rendered Kubernetes YAML reveals ConfigMaps & Secrets toggle and updates preview counts live.
      fireEvent.change(textarea, {
        target: {
          value: `
apiVersion: v1
kind: Service
metadata:
  name: api-svc
spec:
  selector:
    app: api
  ports:
    - port: 80
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: api
spec:
  template:
    metadata:
      labels:
        app: api
    spec:
      containers:
        - name: api
          image: ghcr.io/acme/api:1.0
          envFrom:
            - secretRef:
                name: api-secret
---
apiVersion: v1
kind: Secret
metadata:
  name: api-secret
stringData:
  TOKEN: "UI_SECRET_SHOULD_NOT_APPEAR"
`
        }
      });

      expect(screen.getByText('Kubernetes / Helm YAML')).toBeInTheDocument();
      expect(screen.getByTestId('infra-import-preview')).toHaveTextContent('2 nodes');

      // Toggle ConfigMaps & Secrets on -> 3 nodes (Service + Deployment + Secret metadata).
      fireEvent.click(screen.getByRole('switch', { name: 'Include ConfigMaps and Secrets' }));
      expect(screen.getByTestId('infra-import-preview')).toHaveTextContent('3 nodes');

      fireEvent.click(screen.getByRole('button', { name: 'New Diagram' }));
      await waitFor(() => {
        expect(onComplete).toHaveBeenCalledTimes(1);
      });
      const state = useEditorStore.getState();
      expect(state.document.items).toHaveLength(3);
      expect(JSON.stringify(state.document)).not.toContain('UI_SECRET_SHOULD_NOT_APPEAR');
    });

    it('imports multi-file Podman Quadlets via file input in ImportExportPanel', async () => {
      const onComplete = vi.fn();
      const { container } = render(<ImportExportPanel onComplete={onComplete} />);

      fireEvent.click(screen.getByRole('tab', { name: 'Infrastructure' }));
      const fileInput = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
      expect(fileInput).toBeTruthy();

      const podFile = new File(['[Pod]\nPodName=media\n'], 'media.pod', { type: 'text/plain' });
      const webFile = new File(['[Container]\nImage=caddy:2\nPod=media.pod\n'], 'web.container', {
        type: 'text/plain'
      });
      const dbFile = new File(
        ['[Unit]\nBefore=web.container\n[Container]\nImage=postgres:16\nPod=media.pod\n'],
        'db.container',
        { type: 'text/plain' }
      );
      // jsdom File.prototype.text may be absent in older setups; ensure .text() resolves cleanly.
      for (const [file, content] of [
        [podFile, '[Pod]\nPodName=media\n'],
        [webFile, '[Container]\nImage=caddy:2\nPod=media.pod\n'],
        [dbFile, '[Container]\nImage=postgres:16\nPod=media.pod\n']
      ] as const) {
        Object.defineProperty(file, 'text', { value: async () => content });
      }

      fireEvent.change(fileInput, { target: { files: [podFile, webFile, dbFile] } });

      await waitFor(() => {
        expect(screen.getByText('Podman Quadlets')).toBeInTheDocument();
      });
      expect(screen.getByText('media.pod')).toBeInTheDocument();
      expect(screen.getByTestId('infra-import-preview')).toHaveTextContent('2 nodes');

      // Removing a file chip updates preview live.
      fireEvent.click(screen.getByRole('button', { name: 'Remove db.container' }));
      await waitFor(() => {
        expect(screen.getByTestId('infra-import-preview')).toHaveTextContent('1 nodes');
      });
    });
  });

  describe('SettingsPanel', () => {
    it('switches Scroll & Trackpad wheelBehavior between Auto, Trackpad, and Mouse', () => {
      render(<SettingsPanel />);

      const autoBtn = screen.getByRole('button', { name: 'Auto' });
      const trackpadBtn = screen.getByRole('button', { name: 'Trackpad' });
      const mouseBtn = screen.getByRole('button', { name: 'Mouse' });

      expect(autoBtn).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(trackpadBtn);
      expect(useEditorStore.getState().settings.wheelBehavior).toBe('trackpad');
      expect(trackpadBtn).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(mouseBtn);
      expect(useEditorStore.getState().settings.wheelBehavior).toBe('mouse');
      expect(mouseBtn).toHaveAttribute('aria-pressed', 'true');
    });
  });
});
