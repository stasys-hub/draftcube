import { describe, expect, it } from 'vitest';
import { getCoreIconDataUrl, getCoreIconSvg } from '../catalog/coreIconSvgs.js';
import { CORE_ICONS } from '../catalog/defaultIcons.js';
import { applyCommands } from '../commands.js';
import { resolveConnectorLabelPlacements } from '../connectorLabels.js';
import { createEmptyDiagram } from '../schema/diagram.js';
import {
  computeNodeLabelLayout,
  exportDiagramToSvg,
  formatNodeDescriptionLines,
  getPolylinePointAt,
  resolveEffectiveIconScale
} from '../svg.js';

describe('exportDiagramToSvg', () => {
  it('renders an empty diagram into valid deterministic SVG', () => {
    const empty = createEmptyDiagram('Empty Diagram');
    const svg1 = exportDiagramToSvg(empty);
    const svg2 = exportDiagramToSvg(empty);

    expect(svg1).toBe(svg2);
    expect(svg1).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(svg1).toContain('viewBox="0 0 800 600"');
    expect(svg1).toContain('<title>Empty Diagram</title>');
    expect(svg1.endsWith('</svg>')).toBe(true);
  });

  it('renders zones, routed connectors, depth-sorted nodes, custom safe icons, and text boxes', () => {
    const { document } = applyCommands(createEmptyDiagram('Cloud Architecture'), [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:safe',
          name: 'Safe Icon',
          url: 'data:image/png;base64,iVBORw0KGgo=',
          isIsometric: true,
          collection: 'custom'
        }
      },
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:unsafe',
          name: 'Unsafe',
          url: 'javascript:alert(1)',
          isIsometric: true,
          collection: 'custom'
        }
      },
      {
        type: 'upsertZone',
        id: 'vpc',
        from: { x: -1, y: -1 },
        to: { x: 5, y: 3 },
        color: 'blue',
        label: 'Production VPC'
      },
      {
        type: 'upsertNode',
        id: 'gw',
        name: 'API Gateway',
        icon: 'core:gateway',
        tile: { x: 0, y: 0 }
      },
      {
        type: 'upsertNode',
        id: 'blocker',
        name: 'Cache',
        icon: 'custom:safe',
        tile: { x: 2, y: 0 }
      },
      {
        type: 'upsertNode',
        id: 'db',
        name: 'Database',
        icon: 'custom:unsafe',
        tile: { x: 4, y: 0 }
      },
      {
        type: 'connectNodes',
        id: 'c1',
        sourceItemId: 'gw',
        targetItemId: 'db',
        style: 'DASHED',
        direction: 'BIDIRECTIONAL',
        description: 'HTTPS'
      },
      {
        type: 'upsertTextBox',
        id: 'tb1',
        tile: { x: 2, y: 2 },
        content: 'Primary Cluster',
        fontSize: 16,
        orientation: 'X'
      }
    ]);

    const svg = exportDiagramToSvg(document, {
      theme: 'dark',
      showGrid: true,
      padding: 40,
      tileSize: 80
    });

    expect(svg).toContain('data-theme="dark"');
    expect(svg).toContain('fill="#141416"');
    expect(svg).toContain('<g class="grid"');
    expect(svg).toContain('data-zone-id="vpc"');
    expect(svg).toContain('matrix(0.86, 0.43, -0.86, 0.43');
    expect(svg).toContain('Production VPC');
    expect(svg).toContain('data-connector-id="c1"');
    expect(svg).toContain('stroke-dasharray="10 6"');
    expect(svg).toContain('HTTPS');
    expect(svg).toContain('API Gateway');
    expect(svg).toContain('GW');
    expect(svg).toContain('<image href="data:image/png;base64,iVBORw0KGgo="');
    expect(svg).not.toContain('javascript:alert(1)');
    expect(svg).toContain('Primary Cluster');

    // Verify painter's order: zones -> connectors -> nodes -> connector-labels -> text-boxes
    const zonesPos = svg.indexOf('<g class="zones">');
    const connectorsPos = svg.indexOf('<g class="connectors">');
    const nodesPos = svg.indexOf('<g class="nodes">');
    const connectorLabelsPos = svg.indexOf('<g class="connector-labels">');
    const textBoxesPos = svg.indexOf('<g class="text-boxes">');
    expect(zonesPos).toBeLessThan(connectorsPos);
    expect(connectorsPos).toBeLessThan(nodesPos);
    expect(nodesPos).toBeLessThan(connectorLabelsPos);
    expect(connectorLabelsPos).toBeLessThan(textBoxesPos);
  });

  it('escapes XML special characters across all user-controlled text to prevent XSS', () => {
    const xssPayload = `<script>alert("xss")</script> & 'quotes'`;
    const { document } = applyCommands(createEmptyDiagram(xssPayload), [
      { type: 'upsertZone', id: 'z1', from: { x: 0, y: 0 }, to: { x: 2, y: 2 }, label: xssPayload },
      { type: 'upsertNode', id: 'n1', name: xssPayload, tile: { x: 1, y: 1 } },
      { type: 'upsertNode', id: 'n2', name: 'Safe', tile: { x: 3, y: 1 } },
      {
        type: 'connectNodes',
        id: 'c1',
        sourceItemId: 'n1',
        targetItemId: 'n2',
        description: xssPayload
      },
      { type: 'upsertTextBox', id: 'tb1', tile: { x: 1, y: 3 }, content: xssPayload }
    ]);

    const svg = exportDiagramToSvg(document, { theme: 'light', background: '#ffffff' });
    expect(svg).not.toContain('<script>');
    expect(svg).toContain(
      '&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &apos;quotes&apos;'
    );
  });

  it('throws when given a non-existent viewId', () => {
    const doc = createEmptyDiagram('Test');
    expect(() => exportDiagramToSvg(doc, { viewId: 'nope' })).toThrow(/View "nope" not found/);
  });

  it('provides clean MIT isometric SVGs for every core icon and renders flat 2D icons on 2.5D isometric tiles', () => {
    for (const icon of CORE_ICONS) {
      const svgMarkup = getCoreIconSvg(icon.id);
      const dataUrl = getCoreIconDataUrl(icon.id);
      expect(svgMarkup).toBeTruthy();
      expect(svgMarkup).toContain('<svg ');
      expect(svgMarkup?.toLowerCase()).not.toContain('<script');
      expect(dataUrl?.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    }

    const { document } = applyCommands(createEmptyDiagram('Isometric Parity'), [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'iconify:simple-icons:postgresql',
          name: 'PostgreSQL',
          url: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Ccircle%20r%3D%225%22%2F%3E%3C%2Fsvg%3E',
          collection: 'simple-icons',
          isIsometric: false
        }
      },
      {
        type: 'upsertNode',
        id: 'core-srv',
        name: 'Core Server',
        icon: 'core:server',
        tile: { x: 0, y: 0 }
      },
      {
        type: 'upsertNode',
        id: 'flat-pg',
        name: 'PostgreSQL',
        icon: 'iconify:simple-icons:postgresql',
        tile: { x: 2, y: 0 }
      }
    ]);

    const svg = exportDiagramToSvg(document, { theme: 'dark' });
    expect(svg).toContain('data-core-icon="core:server"');
    expect(svg).toContain('data-icon-glyph="SRV"');
    // Flat 2D logo is projected onto the 2.5D isometric tile surface via the exact 2:1 matrix.
    expect(svg).toContain('matrix(0.5, 0.25, -0.5, 0.25, 0, 0)');
    expect(svg).toContain('fill="#f8fafc"');

    // Projection can be disabled cleanly to keep flat 2D logos upright.
    const uprightSvg = exportDiagramToSvg(document, { theme: 'dark', projectFlatIcons: false });
    expect(uprightSvg).not.toContain('matrix(0.5, 0.25, -0.5, 0.25, 0, 0)');
    expect(uprightSvg).toContain('data-core-icon="core:server"');
  });

  it('renders formatted node descriptions beneath titles when enabled and hides them when disabled', () => {
    expect(formatNodeDescriptionLines('**Primary** `Postgres 16` cluster')).toEqual([
      'Primary Postgres 16 cluster'
    ]);
    expect(formatNodeDescriptionLines('   ')).toEqual([]);

    const { document } = applyCommands(createEmptyDiagram('Descriptions'), [
      {
        type: 'upsertNode',
        id: 'db',
        name: 'Database',
        description: '**Primary** `Postgres 16` cluster',
        tile: { x: 0, y: 0 }
      }
    ]);

    const withDesc = exportDiagramToSvg(document, { theme: 'dark', showNodeDescriptions: true });
    expect(withDesc).toContain('class="node-description"');
    expect(withDesc).toContain('Primary Postgres 16 cluster');

    const withoutDesc = exportDiagramToSvg(document, {
      theme: 'dark',
      showNodeDescriptions: false
    });
    expect(withoutDesc).not.toContain('class="node-description"');
    expect(withoutDesc).not.toContain('Primary Postgres 16 cluster');
  });

  it('computes compact vs elevated label layout and renders dotted stems without clipping', () => {
    const compact = computeNodeLabelLayout({
      centerY: 100,
      activeHalfH: 20,
      labelHeight: 0,
      descHeight: 18
    });
    expect(compact.isElevated).toBe(false);
    expect(compact.labelY).toBe(135);
    expect(compact.descTop).toBe(144);

    const elevatedNoDesc = computeNodeLabelLayout({
      centerY: 100,
      activeHalfH: 20,
      labelHeight: 120,
      descHeight: 0
    });
    expect(elevatedNoDesc.isElevated).toBe(true);
    expect(elevatedNoDesc.stemBaseY).toBe(90);
    expect(elevatedNoDesc.stemTopY).toBe(-38);
    expect(elevatedNoDesc.labelY).toBe(-47);
    expect(elevatedNoDesc.labelY).toBeLessThan(100);

    const elevatedWithDesc = computeNodeLabelLayout({
      centerY: 100,
      activeHalfH: 20,
      labelHeight: 120,
      descHeight: 18
    });
    expect(elevatedWithDesc.isElevated).toBe(true);
    expect(elevatedWithDesc.descTop).toBe(-58);
    expect(elevatedWithDesc.labelY).toBe(-67);

    const { document: defaultDoc } = applyCommands(createEmptyDiagram('Labels'), [
      {
        type: 'upsertNode',
        id: 'api',
        name: 'API Gateway',
        description: 'Public edge ingress',
        tile: { x: 0, y: 0 },
        labelHeight: 0
      }
    ]);
    const defaultSvg = exportDiagramToSvg(defaultDoc, { theme: 'light' });
    expect(defaultSvg).not.toContain('data-label-stem');

    const { document: elevatedDoc } = applyCommands(createEmptyDiagram('Labels'), [
      {
        type: 'upsertNode',
        id: 'api',
        name: 'API Gateway',
        description: 'Public edge ingress',
        tile: { x: 0, y: 0 },
        labelHeight: 120
      }
    ]);
    const elevatedSvg = exportDiagramToSvg(elevatedDoc, { theme: 'light' });

    expect(elevatedSvg).toContain('data-label-stem="true"');
    expect(elevatedSvg).toContain('stroke-dasharray="0 5.5"');

    const defaultViewBoxMatch = /viewBox="([^"]+)"/.exec(defaultSvg);
    const elevatedViewBoxMatch = /viewBox="([^"]+)"/.exec(elevatedSvg);
    expect(defaultViewBoxMatch?.[1]).toBeDefined();
    expect(elevatedViewBoxMatch?.[1]).toBeDefined();

    const defaultMinY = Number(defaultViewBoxMatch?.[1]?.split(' ')[1]);
    const elevatedMinY = Number(elevatedViewBoxMatch?.[1]?.split(' ')[1]);
    expect(elevatedMinY).toBeLessThan(defaultMinY);

    // Lifted label text sits above centerY (0 for tile {0, 0}) and inside the SVG viewBox.
    const labelTextMatch = /<text x="0" y="([^"]+)"[^>]*>API Gateway<\/text>/.exec(elevatedSvg);
    const renderedLabelTextY = Number(labelTextMatch?.[1]);
    expect(renderedLabelTextY).toBeLessThan(0);
    expect(renderedLabelTextY).toBeGreaterThan(elevatedMinY);
  });

  it('positions connector labels via labelPosition (0..1) and scales node icons via ViewNode.iconScale and CustomIcon.scale', () => {
    // Arc-length interpolation helper checks
    const lShape = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 }
    ];
    expect(getPolylinePointAt(lShape, 0)).toEqual({ x: 0, y: 0 });
    expect(getPolylinePointAt(lShape, 0.25)).toEqual({ x: 50, y: 0 });
    expect(getPolylinePointAt(lShape, 0.5)).toEqual({ x: 100, y: 0 });
    expect(getPolylinePointAt(lShape, 0.75)).toEqual({ x: 100, y: 50 });
    expect(getPolylinePointAt(lShape, 1)).toEqual({ x: 100, y: 100 });
    expect(getPolylinePointAt(lShape, -5)).toEqual({ x: 0, y: 0 });
    expect(getPolylinePointAt(lShape, 5)).toEqual({ x: 100, y: 100 });

    // Effective icon scale clamping & multiplication checks
    expect(resolveEffectiveIconScale(undefined, undefined)).toBe(1);
    expect(resolveEffectiveIconScale(1.5, 1.2)).toBeCloseTo(1.8, 5);
    expect(resolveEffectiveIconScale(2, 2)).toBe(2.5);
    expect(resolveEffectiveIconScale(0.2, 0.5)).toBe(0.4);

    const tinySvgUrl = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"></svg>').toString('base64')}`;

    const buildDoc = (labelPosition: number, nodeScale: number, customScale: number) =>
      applyCommands(createEmptyDiagram('Scale & Label Pos'), [
        {
          type: 'upsertCustomIcon',
          icon: {
            id: 'pack-k8s',
            name: 'K8s',
            url: tinySvgUrl,
            isIsometric: true,
            collection: 'custom',
            scale: customScale
          }
        },
        {
          type: 'upsertNode',
          id: 'src',
          name: 'Source',
          icon: 'core:gateway',
          tile: { x: 0, y: 0 },
          iconScale: nodeScale
        },
        {
          type: 'upsertNode',
          id: 'dst',
          name: 'Cluster',
          icon: 'pack-k8s',
          tile: { x: 4, y: 0 }
        },
        {
          type: 'connectNodes',
          id: 'c1',
          sourceItemId: 'src',
          targetItemId: 'dst',
          description: 'gRPC',
          labelPosition
        }
      ]).document;

    const svgEarly = exportDiagramToSvg(buildDoc(0.2, 1.5, 1.25), { showGrid: true });
    const svgLate = exportDiagramToSvg(buildDoc(0.8, 1, 1), { showGrid: true });

    // Connector label position moves along the connector path
    const earlyLabelX = Number(/data-label-position="0\.2"><rect x="([^"]+)"/.exec(svgEarly)?.[1]);
    const lateLabelX = Number(/data-label-position="0\.8"><rect x="([^"]+)"/.exec(svgLate)?.[1]);
    expect(Number.isFinite(earlyLabelX)).toBe(true);
    expect(Number.isFinite(lateLabelX)).toBe(true);
    expect(lateLabelX).toBeGreaterThan(earlyLabelX);

    // Scaled nodes reflect effective iconScale in data attribute and <image> dimensions
    expect(svgEarly).toContain(
      'data-node-id="src" data-core-icon="core:gateway" data-icon-glyph="GW" data-icon-scale="1.5"'
    );
    expect(svgEarly).toContain('data-node-id="dst" data-icon-scale="1.25"');

    const scaledImgWidth = Number(
      /data-node-id="src"[^>]*><image[^>]*width="([^"]+)"/.exec(svgEarly)?.[1]
    );
    const defaultImgWidth = Number(
      /data-node-id="src"[^>]*><image[^>]*width="([^"]+)"/.exec(svgLate)?.[1]
    );
    expect(scaledImgWidth).toBeCloseTo(defaultImgWidth * 1.5, 1);

    // Viewport-only grid vignette mask must never leak into exported SVGs
    expect(svgEarly).not.toContain('grid-vignette');
  });

  it('embeds reduced-motion-safe CSS flow animation in SVG only when connectors are animated', () => {
    const staticDoc = applyCommands(createEmptyDiagram('Static Flow'), [
      { type: 'upsertNode', id: 'a', name: 'A', tile: { x: 0, y: 0 } },
      { type: 'upsertNode', id: 'b', name: 'B', tile: { x: 3, y: 0 } },
      { type: 'connectNodes', id: 'c-static', sourceItemId: 'a', targetItemId: 'b', style: 'SOLID' }
    ]).document;

    const staticSvg = exportDiagramToSvg(staticDoc);
    expect(staticSvg).not.toContain('<style>');
    expect(staticSvg).not.toContain('data-animated="true"');

    const animatedDoc = applyCommands(createEmptyDiagram('Animated Flow'), [
      { type: 'upsertNode', id: 'a', name: 'A', tile: { x: 0, y: 0 } },
      { type: 'upsertNode', id: 'b', name: 'B', tile: { x: 3, y: 0 } },
      { type: 'upsertNode', id: 'c', name: 'C', tile: { x: 3, y: 3 } },
      {
        type: 'connectNodes',
        id: 'c-fwd',
        sourceItemId: 'a',
        targetItemId: 'b',
        style: 'SOLID',
        direction: 'FORWARD',
        animated: true
      },
      {
        type: 'connectNodes',
        id: 'c-bwd',
        sourceItemId: 'b',
        targetItemId: 'c',
        style: 'DOTTED',
        direction: 'BACKWARD',
        animated: true
      }
    ]).document;

    const animatedSvg = exportDiagramToSvg(animatedDoc);
    expect(animatedSvg).toContain('<style>');
    expect(animatedSvg).toContain('@keyframes draftcube-flow-forward');
    expect(animatedSvg).toContain('@keyframes draftcube-flow-backward');
    expect(animatedSvg).toContain('prefers-reduced-motion:reduce');
    expect(animatedSvg).toContain('data-connector-id="c-fwd"');
    expect(animatedSvg).toContain('data-animated="true"');
    expect(animatedSvg).toContain('class="connector-flow-forward"');
    expect(animatedSvg).toContain('class="connector-flow-backward"');
    expect(animatedSvg).toContain('stroke-opacity="0.28"');
  });

  it('auto-offsets colliding default connector labels while honoring explicit positions', () => {
    const horizontalLine = [
      { x: 0, y: 0 },
      { x: 300, y: 0 }
    ];
    const verticalLine = [
      { x: 150, y: -150 },
      { x: 150, y: 150 }
    ];

    // Crossing default connectors both want (150, 0) at t=0.5; second label shifts away cleanly.
    const crossing = resolveConnectorLabelPlacements([
      { id: 'c1', text: 'HTTPS', points: horizontalLine },
      { id: 'c2', text: 'gRPC', points: verticalLine }
    ]);
    expect(crossing).toHaveLength(2);
    expect(crossing[0]?.position).toBe(0.5);
    expect(crossing[1]?.position).not.toBe(0.5);

    // Explicit user labelPosition is preserved verbatim while default labels route around it.
    const withExplicit = resolveConnectorLabelPlacements([
      { id: 'auto', text: 'Auto', points: horizontalLine },
      { id: 'pinned', text: 'Pinned', points: verticalLine, explicitPosition: 0.5 }
    ]);
    expect(withExplicit.find((l) => l.id === 'pinned')?.position).toBe(0.5);
    expect(withExplicit.find((l) => l.id === 'auto')?.position).not.toBe(0.5);

    // Default label shifts away from a node obstacle sitting directly at its midpoint.
    const avoidingObstacle = resolveConnectorLabelPlacements(
      [{ id: 'c-obs', text: 'API', points: horizontalLine }],
      [{ x: 120, y: -25, width: 60, height: 50 }]
    );
    expect(avoidingObstacle[0]?.position).not.toBe(0.5);
  });
});
