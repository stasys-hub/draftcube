import { describe, expect, it } from 'vitest';
import { getCoreIcon } from '../catalog/defaultIcons.js';
import { applyCommands } from '../commands.js';
import { isTileInsideZone } from '../geometry.js';
import { createEmptyDiagram, diagramDocumentSchema } from '../schema/diagram.js';
import { applyTemplateToView, createDiagramFromTemplate, STARTER_TEMPLATES } from '../templates.js';
import { validateDiagram } from '../validation.js';

describe('starter templates', () => {
  it('exposes the five built-in starter architecture templates', () => {
    expect(STARTER_TEMPLATES.map((template) => template.id)).toEqual([
      'microservices',
      'kubernetes-cluster',
      'event-driven-pipeline',
      'ai-rag-stack',
      'homelab-network'
    ]);

    for (const meta of STARTER_TEMPLATES) {
      expect(meta.name.length).toBeGreaterThan(0);
      expect(meta.category.length).toBeGreaterThan(0);
      expect(meta.description.length).toBeGreaterThan(0);
      expect(meta.nodeCount).toBeGreaterThan(0);
      expect(meta.zoneCount).toBeGreaterThan(0);
      expect(meta.connectorCount).toBeGreaterThan(0);
    }
  });

  it.each(STARTER_TEMPLATES)(
    'creates valid, collision-free diagram for template "$id" with zero validation issues',
    (meta) => {
      const doc = createDiagramFromTemplate(meta.id);

      expect(() => diagramDocumentSchema.parse(doc)).not.toThrow();
      expect(validateDiagram(doc)).toEqual([]);

      const mainView = doc.views[0];
      expect(mainView).toBeDefined();
      expect(doc.title).toBe(meta.name);
      expect(doc.items).toHaveLength(meta.nodeCount);
      expect(mainView?.items).toHaveLength(meta.nodeCount);
      expect(mainView?.zones).toHaveLength(meta.zoneCount);
      expect(mainView?.connectors).toHaveLength(meta.connectorCount);
      expect(mainView?.connectors.some((connector) => connector.animated === true)).toBe(true);

      for (const item of doc.items) {
        expect(getCoreIcon(item.icon)).toBeDefined();
      }

      // Every placed node should reside inside at least one enclosing zone.
      for (const node of mainView?.items ?? []) {
        const insideAnyZone = (mainView?.zones ?? []).some((zone) =>
          isTileInsideZone(node.tile, zone)
        );
        expect(insideAnyZone).toBe(true);
      }
    }
  );

  it('applies customTitle and rejects blank titles or unknown template IDs', () => {
    const custom = createDiagramFromTemplate('microservices', '  Acme Production Mesh  ');
    expect(custom.title).toBe('Acme Production Mesh');
    expect(validateDiagram(custom)).toEqual([]);

    expect(() => createDiagramFromTemplate('microservices', '   ')).toThrow(
      /Diagram title must not be empty/
    );
    expect(() => createDiagramFromTemplate('unknown-template')).toThrow(
      /Unknown starter template "unknown-template"/
    );
  });

  it('preserves homelab-network zones, overlays, node IPs/subtitles, and connector categories/speeds', () => {
    const doc = createDiagramFromTemplate('homelab-network');
    expect(validateDiagram(doc)).toEqual([]);
    expect(doc.overlays.map((o) => o.id)).toEqual(['tailscale', 'wireguard']);

    const view = doc.views[0];
    expect(view?.zones).toHaveLength(3);
    const badgeEdges = new Set(view?.zones.map((z) => z.network?.badgeEdge));
    expect(badgeEdges).toEqual(new Set(['top-left', 'bottom-right', 'bottom-left']));
    expect(
      view?.zones.every((z) => z.network?.vlanId && z.network?.cidr && z.network?.gateway)
    ).toBe(true);

    // Every zone keeps nodes >= 3 tiles apart (Chebyshev distance).
    for (const zone of view?.zones ?? []) {
      const members = (view?.items ?? []).filter((n) => isTileInsideZone(n.tile, zone));
      for (let i = 0; i < members.length; i += 1) {
        for (let j = i + 1; j < members.length; j += 1) {
          const a = members[i];
          const b = members[j];
          if (!a || !b) continue;
          const dist = Math.max(Math.abs(a.tile.x - b.tile.x), Math.abs(a.tile.y - b.tile.y));
          expect(dist).toBeGreaterThanOrEqual(3);
        }
      }
    }

    // All zones maintain >= 3 empty corridor tiles between each other.
    const zones = view?.zones ?? [];
    for (let i = 0; i < zones.length; i += 1) {
      for (let j = i + 1; j < zones.length; j += 1) {
        const a = zones[i];
        const b = zones[j];
        if (!a || !b) continue;
        const gapX = Math.max(a.from.x - b.to.x - 1, b.from.x - a.to.x - 1);
        const gapY = Math.max(a.from.y - b.to.y - 1, b.from.y - a.to.y - 1);
        expect(Math.max(gapX, gapY)).toBeGreaterThanOrEqual(3);
      }
    }

    expect(doc.items.every((item) => Boolean(item.ip))).toBe(true);
    // Redundant subtitles duplicating node name are omitted.
    expect(doc.items.find((i) => i.id === 'router')?.subtitle).toBeUndefined();
    expect(doc.items.find((i) => i.id === 'home-assistant')?.subtitle).toBeUndefined();
    expect(doc.items.find((i) => i.id === 'ups')?.subtitle).toBe('1500VA');
    expect(doc.items.find((i) => i.id === 'ipmi-mgmt')?.subtitle).toBe('IPMI / PiKVM');
    expect(doc.items.find((i) => i.id === 'postgres-lab')?.subtitle).toBe('PostgreSQL 16');
    expect(doc.items.some((item) => item.overlays?.includes('tailscale'))).toBe(true);
    expect(doc.items.some((item) => item.overlays?.includes('wireguard'))).toBe(true);

    const categories = new Set(view?.connectors.map((c) => c.category));
    expect(categories).toEqual(
      new Set(['network', 'storage', 'tunnel', 'mgmt', 'power', 'wireless'])
    );
    expect(view?.connectors.every((c) => Boolean(c.speed))).toBe(true);

    // applyTemplateToView merges overlays cleanly without duplicating existing overlay IDs.
    const { document: target } = applyCommands(createEmptyDiagram('Combined'), [
      {
        type: 'upsertOverlay',
        overlay: {
          id: 'tailscale',
          name: 'Custom Tailscale',
          color: '#7c3aed',
          cidr: '100.64.0.0/10'
        }
      },
      {
        type: 'upsertOverlay',
        overlay: { id: 'netbird', name: 'NetBird', color: '#f97316' }
      },
      {
        type: 'upsertView',
        id: 'lab-view',
        name: 'Homelab'
      }
    ]);

    const applied = applyTemplateToView(target, 'lab-view', 'homelab-network');
    expect(validateDiagram(applied)).toEqual([]);
    expect(applied.overlays.map((o) => o.id)).toEqual(['tailscale', 'netbird', 'wireguard']);
    expect(applied.overlays.find((o) => o.id === 'tailscale')?.name).toBe('Custom Tailscale');

    const labView = applied.views.find((v) => v.id === 'lab-view');
    expect(labView?.zones.map((z) => z.network?.badgeEdge)).toEqual([
      'top-left',
      'bottom-right',
      'bottom-left'
    ]);
    expect(labView?.connectors.every((c) => Boolean(c.category && c.speed))).toBe(true);
    expect(
      applied.items.some((item) => item.ip === '10.10.20.40' && item.subtitle === 'PostgreSQL 16')
    ).toBe(true);
  });
});

describe('applyTemplateToView', () => {
  it('populates a newly added view while preserving existing views and document metadata', () => {
    const { document: initial } = applyCommands(createEmptyDiagram('Platform Specs', 'plat-1'), [
      {
        type: 'setTitle',
        title: 'Platform Specs',
        description: 'Top-level architecture'
      },
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:logo',
          name: 'Custom Logo',
          url: 'data:image/png;base64,iVBORw0KGgo=',
          isIsometric: false,
          collection: 'custom'
        }
      },
      {
        type: 'upsertNode',
        id: 'existing-node',
        name: 'Existing Node',
        icon: 'custom:logo',
        tile: { x: 0, y: 0 }
      },
      {
        type: 'upsertView',
        id: 'view-2',
        name: 'Kubernetes View',
        description: 'Cluster deployment topology'
      }
    ]);

    const updated = applyTemplateToView(initial, 'view-2', 'kubernetes-cluster');

    expect(validateDiagram(updated)).toEqual([]);
    expect(updated.title).toBe('Platform Specs');
    expect(updated.description).toBe('Top-level architecture');
    expect(updated.customIcons).toEqual(initial.customIcons);

    const view1 = updated.views.find((v) => v.id === 'main');
    const view2 = updated.views.find((v) => v.id === 'view-2');
    expect(view1).toEqual(initial.views[0]);
    expect(view2?.id).toBe('view-2');
    expect(view2?.name).toBe('Kubernetes View');
    expect(view2?.description).toBe('Cluster deployment topology');
    expect(view2?.items.length).toBeGreaterThan(0);
    expect(view2?.zones.length).toBeGreaterThan(0);
    expect(view2?.connectors.length).toBeGreaterThan(0);
    expect(updated.items.some((item) => item.id === 'existing-node')).toBe(true);
  });

  it('remaps colliding IDs deterministically when applying the same template to multiple views', () => {
    const view1Doc = createDiagramFromTemplate('microservices', 'Multi-View Mesh');
    const { document: twoViewsDoc } = applyCommands(view1Doc, [
      {
        type: 'upsertView',
        id: 'view-2',
        name: 'Secondary Microservices',
        description: 'DR region'
      }
    ]);

    const populated = applyTemplateToView(twoViewsDoc, 'view-2', 'microservices');

    expect(validateDiagram(populated)).toEqual([]);
    expect(populated.views).toHaveLength(2);

    const view1 = populated.views[0];
    const view2 = populated.views[1];
    expect(view1?.id).toBe('main');
    expect(view2?.id).toBe('view-2');
    expect(view2?.name).toBe('Secondary Microservices');
    expect(view2?.description).toBe('DR region');

    // View 1 items, zones, connectors, and anchors remain completely unchanged.
    expect(view1).toEqual(twoViewsDoc.views[0]);

    // Zero ID collisions across View 1 and View 2 for items, zones, connectors, and anchors.
    const v1ItemIds = new Set(view1?.items.map((i) => i.id));
    const v2ItemIds = new Set(view2?.items.map((i) => i.id));
    for (const id of v2ItemIds) {
      expect(v1ItemIds.has(id)).toBe(false);
    }
    expect(v2ItemIds.has('view-2__web-client')).toBe(true);

    const v1ZoneIds = new Set(view1?.zones.map((z) => z.id));
    for (const z of view2?.zones ?? []) {
      expect(v1ZoneIds.has(z.id)).toBe(false);
    }

    const v1ConnIds = new Set(view1?.connectors.map((c) => c.id));
    const v1AnchorIds = new Set(
      (view1?.connectors ?? []).flatMap((c) => c.anchors.map((a) => a.id))
    );
    for (const conn of view2?.connectors ?? []) {
      expect(v1ConnIds.has(conn.id)).toBe(false);
      for (const anchor of conn.anchors) {
        expect(v1AnchorIds.has(anchor.id)).toBe(false);
        if (anchor.ref.item) {
          expect(v2ItemIds.has(anchor.ref.item)).toBe(true);
        }
      }
    }
  });

  it('replaces prior elements in the target view and prunes orphaned items not used by other views', () => {
    const { document: docWithOldElements } = applyCommands(createEmptyDiagram('Prune Test'), [
      {
        type: 'upsertNode',
        id: 'shared-node',
        name: 'Shared Service',
        tile: { x: 0, y: 0 }
      },
      {
        type: 'upsertView',
        id: 'view-2',
        name: 'View 2'
      },
      {
        type: 'upsertNode',
        viewId: 'view-2',
        id: 'shared-node',
        name: 'Shared Service',
        tile: { x: 0, y: 0 }
      },
      {
        type: 'upsertNode',
        viewId: 'view-2',
        id: 'orphan-node',
        name: 'Old Orphan',
        tile: { x: 2, y: 0 }
      },
      {
        type: 'upsertZone',
        viewId: 'view-2',
        id: 'old-zone',
        from: { x: 0, y: 0 },
        to: { x: 2, y: 2 },
        label: 'Old Zone'
      },
      {
        type: 'connectNodes',
        viewId: 'view-2',
        id: 'old-conn',
        sourceItemId: 'shared-node',
        targetItemId: 'orphan-node'
      },
      {
        type: 'upsertTextBox',
        viewId: 'view-2',
        id: 'old-tb',
        tile: { x: 1, y: 1 },
        content: 'Old Note'
      }
    ]);

    const updated = applyTemplateToView(docWithOldElements, 'view-2', 'ai-rag-stack');

    expect(validateDiagram(updated)).toEqual([]);
    // Shared item used by View 1 is preserved; orphan-node used only in View 2 is pruned.
    expect(updated.items.some((item) => item.id === 'shared-node')).toBe(true);
    expect(updated.items.some((item) => item.id === 'orphan-node')).toBe(false);

    const view2 = updated.views.find((v) => v.id === 'view-2');
    expect(view2?.zones.some((z) => z.id === 'old-zone')).toBe(false);
    expect(view2?.connectors.some((c) => c.id === 'old-conn')).toBe(false);
    expect(view2?.textBoxes).toEqual([]);
    expect(view2?.items.some((n) => n.id === 'orphan-node')).toBe(false);
    expect(view2?.items.some((n) => n.id === 'orchestrator')).toBe(true);
  });

  it('throws clear errors on unknown viewId or unknown templateId', () => {
    const doc = createEmptyDiagram('Error Cases');

    expect(() => applyTemplateToView(doc, 'missing-view', 'microservices')).toThrow(
      /View "missing-view" not found/
    );
    expect(() => applyTemplateToView(doc, 'main', 'does-not-exist')).toThrow(
      /Unknown starter template "does-not-exist"/
    );
  });
});
