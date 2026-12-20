import {
  applyCommands,
  createEmptyDiagram,
  DEFAULT_TILE_SIZE,
  type DiagramDocument,
  normalizeBounds,
  type ZoneNetworkBadgeEdge
} from '@draftcube/core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConnectorLabelLayer } from '@/components/canvas/ConnectorLabelLayer';
import { ConnectorLayer } from '@/components/canvas/ConnectorLayer';
import { getIsoDiamondPoints } from '@/components/canvas/canvasMath';
import { routeViewConnectors } from '@/components/canvas/connectorRouting';
import { IsometricCanvas } from '@/components/canvas/IsometricCanvas';
import { NodeLayer } from '@/components/canvas/NodeLayer';
import { ZoneLayer } from '@/components/canvas/ZoneLayer';
import { RightInspector } from '@/components/hud/RightInspector';
import { LayersPanel } from '@/components/sidebar/panels/LayersPanel';
import { SettingsPanel } from '@/components/sidebar/panels/SettingsPanel';
import { useEditorStore } from '@/store/editorStore';

const buildNetworkDoc = (): DiagramDocument => {
  const base = createEmptyDiagram('Homelab Network', 'homelab-net');
  const { document } = applyCommands(base, [
    {
      type: 'upsertOverlay',
      overlay: { id: 'tailscale', name: 'Tailscale', color: '#6366f1', cidr: '100.64.0.0/10' }
    },
    {
      type: 'upsertZone',
      viewId: 'main',
      id: 'vlan-20',
      from: { x: 0, y: 0 },
      to: { x: 6, y: 4 },
      color: 'blue',
      label: 'Servers',
      network: {
        vlanId: 20,
        cidr: '10.10.20.0/24',
        gateway: '10.10.20.1',
        note: 'Core infra subnet'
      }
    },
    {
      type: 'upsertNode',
      viewId: 'main',
      id: 'pve-01',
      name: 'Proxmox 01',
      icon: 'core:server',
      tile: { x: 2, y: 2 },
      ip: '10.10.20.10',
      subtitle: 'pve-01',
      overlays: ['tailscale']
    },
    {
      type: 'upsertNode',
      viewId: 'main',
      id: 'nas-01',
      name: 'TrueNAS',
      icon: 'core:database',
      tile: { x: 4, y: 2 },
      ip: '10.10.20.20'
    },
    {
      type: 'connectNodes',
      viewId: 'main',
      id: 'link-storage',
      sourceItemId: 'pve-01',
      targetItemId: 'nas-01',
      description: 'NFS',
      category: 'storage',
      speed: '10G',
      color: '#10b981',
      style: 'SOLID'
    },
    {
      type: 'connectNodes',
      viewId: 'main',
      id: 'link-tunnel',
      sourceItemId: 'pve-01',
      targetItemId: 'nas-01',
      description: 'WireGuard',
      category: 'tunnel',
      speed: '1G',
      color: '#6366f1',
      style: 'DASHED'
    }
  ]);
  return document;
};

describe('ADR-0015 Network Zones, Node IP Metadata, Link Categories & Overlays', () => {
  const initialSnapshot = useEditorStore.getState();

  beforeEach(() => {
    useEditorStore.setState({
      ...initialSnapshot,
      diagramId: 'homelab-net',
      document: buildNetworkDoc(),
      activeViewId: 'main',
      past: [],
      future: [],
      dirty: false,
      selection: { nodeIds: [], zoneIds: [], connectorIds: [], textBoxIds: [] },
      showNetworkBadges: true,
      hiddenConnectorCategories: [],
      showOverlays: true,
      connectorLabelMode: 'compact',
      hoveredConnectorId: null,
      settings: { ...initialSnapshot.settings, showNodeDescriptions: true },
      clipboard: null
    });
  });

  afterEach(() => {
    cleanup();
  });

  describe('editorStore view state & command wrappers', () => {
    it('toggles network badges, overlay visibility, and connector category filters without polluting undo history', () => {
      const store = useEditorStore.getState();
      expect(store.showNetworkBadges).toBe(true);
      expect(store.showOverlays).toBe(true);
      expect(store.hiddenConnectorCategories).toEqual([]);

      store.setShowNetworkBadges(false);
      store.setShowOverlays(false);
      store.toggleConnectorCategoryVisibility('tunnel');
      store.toggleConnectorCategoryVisibility('power');

      const next = useEditorStore.getState();
      expect(next.showNetworkBadges).toBe(false);
      expect(next.showOverlays).toBe(false);
      expect(next.hiddenConnectorCategories).toEqual(['tunnel', 'power']);
      expect(next.past).toHaveLength(0);

      next.toggleConnectorCategoryVisibility('tunnel');
      expect(useEditorStore.getState().hiddenConnectorCategories).toEqual(['power']);

      next.resetConnectorLayerFilters();
      expect(useEditorStore.getState().hiddenConnectorCategories).toEqual([]);

      expect(useEditorStore.getState().connectorLabelMode).toBe('compact');
      next.setConnectorLabelMode('full');
      expect(useEditorStore.getState().connectorLabelMode).toBe('full');
      next.setConnectorLabelMode('hover');
      expect(useEditorStore.getState().connectorLabelMode).toBe('hover');
      expect(useEditorStore.getState().past).toHaveLength(0);
    });

    it('supports undoable upsertOverlay, removeOverlay, and renumberZoneSubnet actions', () => {
      useEditorStore.getState().upsertOverlay({ id: 'netbird', name: 'NetBird', color: '#0ea5e9' });
      expect(useEditorStore.getState().document.overlays.map((o) => o.id)).toEqual([
        'tailscale',
        'netbird'
      ]);

      useEditorStore.getState().removeOverlay('tailscale');
      const afterRemove = useEditorStore.getState().document;
      expect(afterRemove.overlays.map((o) => o.id)).toEqual(['netbird']);
      expect(afterRemove.items.find((i) => i.id === 'pve-01')?.overlays).toBeUndefined();

      useEditorStore.getState().renumberZoneSubnet('vlan-20', '10.20.20.0/24');
      const afterRenumber = useEditorStore.getState().document;
      const zone = afterRenumber.views[0]?.zones.find((z) => z.id === 'vlan-20');
      expect(zone?.network?.cidr).toBe('10.20.20.0/24');
      expect(zone?.network?.gateway).toBe('10.20.20.1');
      expect(afterRenumber.items.find((i) => i.id === 'pve-01')?.ip).toBe('10.20.20.10');
      expect(afterRenumber.items.find((i) => i.id === 'nas-01')?.ip).toBe('10.20.20.20');

      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document.items.find((i) => i.id === 'pve-01')?.ip).toBe(
        '10.10.20.10'
      );
    });

    it('preserves network, ip, subtitle, overlays, category, and speed across copy/paste', () => {
      useEditorStore.getState().setSelection({
        nodeIds: ['pve-01', 'nas-01'],
        zoneIds: ['vlan-20']
      });
      useEditorStore.getState().copySelection();
      useEditorStore.getState().pasteClipboard();

      const state = useEditorStore.getState();
      const pastedNode = state.document.items.find((item) => item.id === 'pve-01-copy');
      const pastedZone = state.document.views[0]?.zones.find((zone) => zone.id === 'vlan-20-copy');
      const pastedConn = state.document.views[0]?.connectors.find(
        (conn) => conn.id === 'link-storage-copy'
      );

      expect(pastedNode?.ip).toBe('10.10.20.10');
      expect(pastedNode?.subtitle).toBe('pve-01');
      expect(pastedNode?.overlays).toEqual(['tailscale']);
      expect(pastedZone?.network?.vlanId).toBe(20);
      expect(pastedZone?.network?.cidr).toBe('10.10.20.0/24');
      expect(pastedConn?.category).toBe('storage');
      expect(pastedConn?.speed).toBe('10G');
    });

    it('populates the active view when applying the homelab-network starter template', () => {
      useEditorStore.getState().setDocument(createEmptyDiagram('Blank', 'blank-net'), {
        id: 'blank-net',
        markClean: true
      });

      useEditorStore.getState().applyTemplateToActiveView('homelab-network');

      const state = useEditorStore.getState();
      const view = state.document.views.find((v) => v.id === state.activeViewId);
      expect(view).toBeDefined();
      expect(state.document.overlays.map((o) => o.id)).toEqual(['tailscale', 'wireguard']);
      expect(view?.zones).toHaveLength(3);
      expect(view?.zones.every((zone) => Boolean(zone.network))).toBe(true);
      expect(view?.zones.map((zone) => zone.network?.badgeEdge)).toEqual([
        'top-left',
        'bottom-right',
        'bottom-left'
      ]);
      expect(state.document.items.some((item) => Boolean(item.ip))).toBe(true);
      expect(new Set(view?.connectors.map((c) => c.category).filter(Boolean)).size).toBe(6);
      expect(state.validationIssues).toEqual([]);
    });
  });

  describe('ZoneInspector network editing & renumbering', () => {
    it('toggles network metadata off and on, edits VLAN/CIDR/Gateway/Note, and renumbers member IPs', () => {
      useEditorStore.getState().setSelection({ zoneIds: ['vlan-20'] });
      render(<RightInspector />);

      const vlanInput = screen.getByLabelText('VLAN ID') as HTMLInputElement;
      const cidrInput = screen.getByLabelText('CIDR') as HTMLInputElement;
      const gwInput = screen.getByLabelText('Gateway') as HTMLInputElement;
      const noteInput = screen.getByLabelText('Policy / Note') as HTMLInputElement;

      expect(vlanInput.value).toBe('20');
      expect(cidrInput.value).toBe('10.10.20.0/24');
      expect(gwInput.value).toBe('10.10.20.1');
      expect(noteInput.value).toBe('Core infra subnet');

      fireEvent.change(cidrInput, { target: { value: '10.99.20.0/24' } });
      const renumberBtn = screen.getByTestId('renumber-zone-ips-btn');
      expect(renumberBtn.textContent).toContain('Renumber member IPs (2)');
      fireEvent.click(renumberBtn);

      const updatedDoc = useEditorStore.getState().document;
      expect(updatedDoc.views[0]?.zones[0]?.network?.cidr).toBe('10.99.20.0/24');
      expect(updatedDoc.items.find((i) => i.id === 'pve-01')?.ip).toBe('10.99.20.10');
      expect(updatedDoc.items.find((i) => i.id === 'nas-01')?.ip).toBe('10.99.20.20');

      const toggle = screen.getByRole('switch', { name: 'Network / Subnet' });
      fireEvent.click(toggle);
      expect(useEditorStore.getState().document.views[0]?.zones[0]?.network).toBeUndefined();

      fireEvent.click(toggle);
      expect(useEditorStore.getState().document.views[0]?.zones[0]?.network).toEqual({});
    });

    it('cycles badgeEdge clockwise with the rotate button, selects edges directly, and preserves badgeEdge on field edits', () => {
      useEditorStore.getState().setSelection({ zoneIds: ['vlan-20'] });
      render(<RightInspector />);

      const rotateBtn = screen.getByRole('button', { name: 'Cycle network badge edge' });
      const edgeLabel = screen.getByTestId('zone-badge-edge-label');
      const getBadgeEdge = () =>
        useEditorStore.getState().document.views[0]?.zones[0]?.network?.badgeEdge;

      expect(edgeLabel.textContent).toBe('Bottom-Right');
      expect(
        screen.getByRole('button', { name: 'Bottom-Right badge edge' }).getAttribute('aria-pressed')
      ).toBe('true');

      fireEvent.click(rotateBtn);
      expect(getBadgeEdge()).toBe('bottom-left');
      expect(edgeLabel.textContent).toBe('Bottom-Left');

      fireEvent.click(rotateBtn);
      expect(getBadgeEdge()).toBe('top-left');
      expect(edgeLabel.textContent).toBe('Top-Left');

      fireEvent.click(rotateBtn);
      expect(getBadgeEdge()).toBe('top-right');
      expect(edgeLabel.textContent).toBe('Top-Right');

      fireEvent.click(rotateBtn);
      expect(getBadgeEdge()).toBe('bottom-right');
      expect(edgeLabel.textContent).toBe('Bottom-Right');

      // Direct click selection on the isometric diamond SVG.
      const topLeftEdge = screen.getByRole('button', { name: 'Top-Left badge edge' });
      fireEvent.click(topLeftEdge);
      expect(getBadgeEdge()).toBe('top-left');
      expect(topLeftEdge.getAttribute('aria-pressed')).toBe('true');
      expect(edgeLabel.textContent).toBe('Top-Left');

      // Editing VLAN/note must preserve badgeEdge.
      const noteInput = screen.getByLabelText('Policy / Note') as HTMLInputElement;
      fireEvent.change(noteInput, { target: { value: 'Updated note' } });
      fireEvent.blur(noteInput);
      const updatedNetwork = useEditorStore.getState().document.views[0]?.zones[0]?.network;
      expect(updatedNetwork?.note).toBe('Updated note');
      expect(updatedNetwork?.badgeEdge).toBe('top-left');
    });
  });

  describe('NodeInspector IP, sub-label, and overlay chips', () => {
    it('edits IP address, sub-label, and toggles overlay membership', () => {
      useEditorStore.getState().setSelection({ nodeIds: ['nas-01'] });
      render(<RightInspector />);

      const ipInput = screen.getByLabelText('IP Address') as HTMLInputElement;
      const subInput = screen.getByLabelText('Sub-label') as HTMLInputElement;
      fireEvent.change(ipInput, { target: { value: '10.10.20.25' } });
      fireEvent.blur(ipInput);
      fireEvent.change(subInput, { target: { value: 'zfs-pool' } });
      fireEvent.blur(subInput);

      const overlaySection = screen.getByTestId('inspector-node-overlays');
      const tailscaleBtn = within(overlaySection).getByRole('button', { name: 'Tailscale' });
      expect(tailscaleBtn.getAttribute('aria-pressed')).toBe('false');
      fireEvent.click(tailscaleBtn);

      const updated = useEditorStore.getState().document.items.find((i) => i.id === 'nas-01');
      expect(updated?.ip).toBe('10.10.20.25');
      expect(updated?.subtitle).toBe('zfs-pool');
      expect(updated?.overlays).toEqual(['tailscale']);
    });
  });

  describe('ConnectorInspector link category & speed', () => {
    it('applies category presets on switch and edits speed tag', () => {
      useEditorStore.getState().setSelection({ connectorIds: ['link-storage'] });
      render(<RightInspector />);

      const categorySelect = screen.getByLabelText('Link Category') as HTMLSelectElement;
      const speedInput = screen.getByLabelText('Speed / Tag') as HTMLInputElement;
      expect(categorySelect.value).toBe('storage');
      expect(speedInput.value).toBe('10G');

      fireEvent.change(categorySelect, { target: { value: 'tunnel' } });
      let conn = useEditorStore.getState().document.views[0]?.connectors[0];
      expect(conn?.category).toBe('tunnel');
      expect(conn?.style).toBe('DASHED');
      expect(conn?.color).toBe('#6366f1');

      fireEvent.change(speedInput, { target: { value: '2×2.5G' } });
      fireEvent.blur(speedInput);
      conn = useEditorStore.getState().document.views[0]?.connectors[0];
      expect(conn?.speed).toBe('2×2.5G');

      fireEvent.change(categorySelect, { target: { value: '' } });
      conn = useEditorStore.getState().document.views[0]?.connectors[0];
      expect(conn?.category).toBeUndefined();
    });
  });

  describe('LayersPanel & SettingsPanel', () => {
    it('toggles link layer visibility, resets filters, and manages overlay networks', () => {
      render(<LayersPanel />);

      fireEvent.click(screen.getByTestId('link-layer-toggle-tunnel'));
      expect(useEditorStore.getState().hiddenConnectorCategories).toEqual(['tunnel']);

      fireEvent.click(screen.getByRole('button', { name: 'Show all' }));
      expect(useEditorStore.getState().hiddenConnectorCategories).toEqual([]);

      fireEvent.click(screen.getByRole('button', { name: 'Hide overlays' }));
      expect(useEditorStore.getState().showOverlays).toBe(false);

      fireEvent.click(screen.getByRole('button', { name: 'New overlay network' }));
      fireEvent.change(screen.getByLabelText('Overlay name'), { target: { value: 'ZeroTier' } });
      fireEvent.change(screen.getByLabelText('Overlay CIDR'), {
        target: { value: '10.147.17.0/24' }
      });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));

      expect(useEditorStore.getState().document.overlays.map((o) => o.id)).toEqual([
        'tailscale',
        'zerotier'
      ]);

      fireEvent.click(screen.getByRole('button', { name: 'Remove overlay Tailscale' }));
      expect(useEditorStore.getState().document.overlays.map((o) => o.id)).toEqual(['zerotier']);
    });

    it('toggles Show network badges and Connector labels mode from SettingsPanel', () => {
      render(<SettingsPanel />);
      const toggle = screen.getByRole('switch', { name: 'Show network badges' });
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      fireEvent.click(toggle);
      expect(useEditorStore.getState().showNetworkBadges).toBe(false);

      const compactBtn = screen.getByRole('button', { name: 'Compact' });
      const fullBtn = screen.getByRole('button', { name: 'Full' });
      const hoverBtn = screen.getByRole('button', { name: 'Hover' });
      expect(compactBtn.getAttribute('aria-pressed')).toBe('true');

      fireEvent.click(fullBtn);
      expect(useEditorStore.getState().connectorLabelMode).toBe('full');
      expect(fullBtn.getAttribute('aria-pressed')).toBe('true');

      fireEvent.click(hoverBtn);
      expect(useEditorStore.getState().connectorLabelMode).toBe('hover');
      expect(hoverBtn.getAttribute('aria-pressed')).toBe('true');
    });
  });

  describe('Canvas layers rendering', () => {
    it('renders zone network badge with gateway/note tooltip and hides when showNetworkBadges is false', () => {
      const doc = useEditorStore.getState().document;
      const view = doc.views[0];
      if (!view) throw new Error('missing view');

      const { container, rerender } = render(
        <svg role="img" aria-label="zone test">
          <ZoneLayer
            zones={view.zones}
            viewId={view.id}
            colorMap={new Map()}
            tool="select"
            selectedZoneIds={[]}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            shouldSuppressClick={() => false}
            isSpacePanning={false}
            showNetworkBadges
          />
        </svg>
      );

      const badge = container.querySelector('.draftcube-zone-network-badge');
      expect(badge?.getAttribute('data-network-badge')).toBe('VLAN 20 · 10.10.20.0/24');
      expect(badge?.querySelector('title')?.textContent).toContain('10.10.20.1');
      expect(badge?.querySelector('title')?.textContent).toContain('Core infra subnet');
      const halo = badge?.querySelector('.draftcube-zone-network-badge-bg');
      expect(halo?.tagName.toLowerCase()).toBe('rect');
      expect(halo?.getAttribute('fill')).toBe('var(--surface-elevated)');
      expect(halo?.getAttribute('fill-opacity')).toBe('0.8');

      rerender(
        <svg role="img" aria-label="zone test">
          <ZoneLayer
            zones={view.zones}
            viewId={view.id}
            colorMap={new Map()}
            tool="select"
            selectedZoneIds={[]}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            shouldSuppressClick={() => false}
            isSpacePanning={false}
            showNetworkBadges={false}
          />
        </svg>
      );
      expect(container.querySelector('.draftcube-zone-network-badge')).toBeNull();
    });

    it('renders data-badge-edge and matching isometric matrix transform for all 4 edges', () => {
      const doc = useEditorStore.getState().document;
      const baseView = doc.views[0];
      const baseZone = baseView?.zones[0];
      if (!baseView || !baseZone?.network) throw new Error('missing zone');

      const { from, to } = normalizeBounds(baseZone.from, baseZone.to);
      const [top, right, bottom, left] = getIsoDiamondPoints(from, to, DEFAULT_TILE_SIZE);
      const localTop = { x: top.x - top.x, y: top.y - top.y };
      const localRight = { x: right.x - top.x, y: right.y - top.y };
      const localBottom = { x: bottom.x - top.x, y: bottom.y - top.y };
      const localLeft = { x: left.x - top.x, y: left.y - top.y };

      const cases: Array<{
        edge: ZoneNetworkBadgeEdge;
        expectedTransform: string;
        expectedY: string;
      }> = [
        {
          edge: 'bottom-right',
          expectedTransform: `matrix(0.86, -0.43, 0.86, 0.43, ${(localBottom.x + localRight.x) / 2}, ${(localBottom.y + localRight.y) / 2})`,
          expectedY: '-7'
        },
        {
          edge: 'bottom-left',
          expectedTransform: `matrix(0.86, 0.43, -0.86, 0.43, ${(localLeft.x + localBottom.x) / 2}, ${(localLeft.y + localBottom.y) / 2})`,
          expectedY: '-7'
        },
        {
          edge: 'top-left',
          expectedTransform: `matrix(0.86, -0.43, 0.86, 0.43, ${(localLeft.x + localTop.x) / 2}, ${(localLeft.y + localTop.y) / 2})`,
          expectedY: '14'
        },
        {
          edge: 'top-right',
          expectedTransform: `matrix(0.86, 0.43, -0.86, 0.43, ${(localTop.x + localRight.x) / 2}, ${(localTop.y + localRight.y) / 2})`,
          expectedY: '14'
        }
      ];

      for (const testCase of cases) {
        const zoneWithEdge = {
          ...baseZone,
          network: { ...baseZone.network, badgeEdge: testCase.edge }
        };
        const { container, unmount } = render(
          <svg role="img" aria-label={`zone ${testCase.edge}`}>
            <ZoneLayer
              zones={[zoneWithEdge]}
              viewId={baseView.id}
              colorMap={new Map()}
              tool="select"
              selectedZoneIds={[]}
              getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
              shouldSuppressClick={() => false}
              isSpacePanning={false}
              showNetworkBadges
            />
          </svg>
        );
        const badgeGroup = container.querySelector('.draftcube-zone-network-badge');
        const badgeText = badgeGroup?.querySelector('text');
        expect(badgeGroup?.getAttribute('transform')).toBe(testCase.expectedTransform);
        expect(badgeText?.getAttribute('data-badge-edge')).toBe(testCase.edge);
        expect(badgeText?.getAttribute('y')).toBe(testCase.expectedY);
        unmount();
      }
    });

    it('renders node sub-labels and overlay dots and respects showNetworkBadges / showOverlays', () => {
      const doc = useEditorStore.getState().document;
      const view = doc.views[0];
      if (!view) throw new Error('missing view');

      const { container, rerender } = render(
        <svg role="img" aria-label="node test">
          <NodeLayer
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            viewId={view.id}
            tool="select"
            selectedNodeIds={[]}
            hoveredNodeId={null}
            connectorDraft={null}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            isSpacePanning={false}
            onConnectorNodePointerDown={() => undefined}
            onConnectorNodePointerUp={() => undefined}
            overlays={doc.overlays}
            showNetworkBadges
            showOverlays
          />
        </svg>
      );

      expect(container.querySelector('[data-node-sublabel="pve-01"]')?.textContent).toBe(
        '10.10.20.10 · pve-01'
      );
      const dot = container.querySelector('[data-overlay-id="tailscale"]');
      expect(dot).not.toBeNull();
      expect(dot?.querySelector('title')?.textContent).toBe('Tailscale');

      rerender(
        <svg role="img" aria-label="node test">
          <NodeLayer
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            viewId={view.id}
            tool="select"
            selectedNodeIds={[]}
            hoveredNodeId={null}
            connectorDraft={null}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            isSpacePanning={false}
            onConnectorNodePointerDown={() => undefined}
            onConnectorNodePointerUp={() => undefined}
            overlays={doc.overlays}
            showNetworkBadges={false}
            showOverlays={false}
          />
        </svg>
      );

      expect(container.querySelector('[data-node-sublabel="pve-01"]')).toBeNull();
      expect(container.querySelector('[data-overlay-id="tailscale"]')).toBeNull();
    });

    it('hides node description box when showNodeDescriptions is false while keeping title and sub-label', () => {
      const baseDoc = useEditorStore.getState().document;
      const doc = {
        ...baseDoc,
        items: baseDoc.items.map((item) =>
          item.id === 'pve-01' ? { ...item, description: 'Primary hypervisor host' } : item
        )
      };
      const view = doc.views[0];
      if (!view) throw new Error('missing view');

      const { container, rerender } = render(
        <svg role="img" aria-label="node description test">
          <NodeLayer
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            viewId={view.id}
            tool="select"
            selectedNodeIds={[]}
            hoveredNodeId={null}
            connectorDraft={null}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            isSpacePanning={false}
            onConnectorNodePointerDown={() => undefined}
            onConnectorNodePointerUp={() => undefined}
            showNodeDescriptions
            showNetworkBadges
          />
        </svg>
      );

      expect(container.querySelector('.draftcube-node-description')?.textContent).toContain(
        'Primary hypervisor host'
      );
      expect(container.querySelector('[data-node-sublabel="pve-01"]')?.textContent).toBe(
        '10.10.20.10 · pve-01'
      );

      rerender(
        <svg role="img" aria-label="node description test">
          <NodeLayer
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            viewId={view.id}
            tool="select"
            selectedNodeIds={[]}
            hoveredNodeId={null}
            connectorDraft={null}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            isSpacePanning={false}
            onConnectorNodePointerDown={() => undefined}
            onConnectorNodePointerUp={() => undefined}
            showNodeDescriptions={false}
            showNetworkBadges
          />
        </svg>
      );

      expect(container.querySelector('.draftcube-node-description')).toBeNull();
      expect(container.querySelector('[data-node-id="pve-01"]')?.textContent).toContain(
        'Proxmox 01'
      );
      expect(container.querySelector('[data-node-sublabel="pve-01"]')?.textContent).toBe(
        '10.10.20.10 · pve-01'
      );
    });

    it('filters connectors by hiddenConnectorCategories and respects compact, full, and hover label modes', () => {
      const doc = useEditorStore.getState().document;
      const view = doc.views[0];
      if (!view) throw new Error('missing view');
      const routed = routeViewConnectors(view.connectors, view.items);

      const { container, rerender } = render(
        <svg role="img" aria-label="connector test">
          <ConnectorLayer
            connectors={view.connectors}
            viewNodes={view.items}
            viewId={view.id}
            colorMap={new Map()}
            tool="select"
            selectedConnectorIds={[]}
            connectorDraft={null}
            getCanvasRect={() => ({ left: 0, top: 0, width: 800, height: 600 })}
            isSpacePanning={false}
            routedEntries={routed}
            renderLabels={false}
            hiddenConnectorCategories={['tunnel']}
          />
          <ConnectorLabelLayer
            routedEntries={routed}
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            colorMap={new Map()}
            selectedConnectorIds={[]}
            hiddenConnectorCategories={['tunnel']}
            labelMode="compact"
          />
        </svg>
      );

      expect(container.querySelector('[data-connector-id="link-storage"]')).not.toBeNull();
      expect(container.querySelector('[data-connector-id="link-tunnel"]')).toBeNull();
      const compactPill = container.querySelector('[data-connector-label="link-storage"]');
      expect(compactPill?.querySelector('text')?.textContent).toBe('10G');
      expect(compactPill?.querySelector('title')?.textContent).toBe('NFS · 10G');
      expect(compactPill?.querySelector('rect')?.getAttribute('height')).toBe('16');
      expect(compactPill?.querySelector('text')?.getAttribute('font-size')).toBe('10');
      expect(container.querySelector('[data-connector-label="link-tunnel"]')).toBeNull();

      rerender(
        <svg role="img" aria-label="connector test">
          <ConnectorLabelLayer
            routedEntries={routed}
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            colorMap={new Map()}
            selectedConnectorIds={[]}
            hiddenConnectorCategories={['tunnel']}
            labelMode="full"
          />
        </svg>
      );
      expect(
        container.querySelector('[data-connector-label="link-storage"] text')?.textContent
      ).toBe('NFS · 10G');

      rerender(
        <svg role="img" aria-label="connector test">
          <ConnectorLabelLayer
            routedEntries={routed}
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            colorMap={new Map()}
            selectedConnectorIds={[]}
            labelMode="hover"
            hoveredConnectorId={null}
          />
        </svg>
      );
      expect(container.querySelector('[data-connector-label="link-storage"]')).toBeNull();
      expect(container.querySelector('[data-connector-label="link-tunnel"]')).toBeNull();

      rerender(
        <svg role="img" aria-label="connector test">
          <ConnectorLabelLayer
            routedEntries={routed}
            viewNodes={view.items}
            items={doc.items}
            customIcons={doc.customIcons}
            colorMap={new Map()}
            selectedConnectorIds={['link-storage']}
            labelMode="hover"
            hoveredConnectorId="link-tunnel"
          />
        </svg>
      );
      expect(
        container.querySelector('[data-connector-label="link-storage"] text')?.textContent
      ).toBe('NFS · 10G');
      expect(
        container.querySelector('[data-connector-label="link-tunnel"] text')?.textContent
      ).toBe('WireGuard · 1G');
    });

    it('renders overlay legend at bottom-left inside IsometricCanvas and toggles with showOverlays', () => {
      const { rerender } = render(<IsometricCanvas />);
      const legend = screen.getByTestId('overlay-legend');
      expect(legend.textContent).toContain('Tailscale');
      expect(legend.className).toContain('left-3');
      expect(legend.className).not.toContain('right-3');
      expect(legend.className).toContain('lg:left-[300px]');

      act(() => {
        useEditorStore.setState((s) => ({
          settings: { ...s.settings, sidebarCollapsed: true }
        }));
      });
      rerender(<IsometricCanvas />);
      expect(screen.getByTestId('overlay-legend').className).toContain('md:bottom-3');
      expect(screen.getByTestId('overlay-legend').className).not.toContain('lg:left-[300px]');

      act(() => {
        useEditorStore.setState({ showOverlays: false });
      });
      rerender(<IsometricCanvas />);
      expect(screen.queryByTestId('overlay-legend')).toBeNull();
    });
  });
});
