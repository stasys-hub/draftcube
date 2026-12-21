import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  applyCommands,
  createEmptyDiagram,
  diagramDocumentSchema,
  exportDiagramToSvg,
  formatZoneNetworkBadge,
  importInfrastructure,
  isIpv4InCidr,
  isTileInsideZone,
  isValidCidr,
  isValidIpAddress,
  nextZoneNetworkBadgeEdge,
  parseIpv4,
  parseIpv4Cidr,
  renumberIpv4InCidr,
  validateDiagram,
  ZONE_NETWORK_BADGE_EDGES
} from '../index.js';

describe('network utilities (ADR-0015)', () => {
  it('parses valid IPv4 addresses and rejects malformed inputs', () => {
    expect(parseIpv4('0.0.0.0')).toBe(0);
    expect(parseIpv4('10.10.20.5')).toBe(((10 << 24) | (10 << 16) | (20 << 8) | 5) >>> 0);
    expect(parseIpv4('255.255.255.255')).toBe(0xffffffff);
    expect(parseIpv4(' 192.168.1.10 ')).toBe(((192 << 24) | (168 << 16) | (1 << 8) | 10) >>> 0);

    expect(parseIpv4('256.0.0.1')).toBeNull();
    expect(parseIpv4('10.0.0')).toBeNull();
    expect(parseIpv4('10.0.0.1.2')).toBeNull();
    expect(parseIpv4('010.0.0.1')).toBeNull();
    expect(parseIpv4('10.0.0.abc')).toBeNull();
    expect(parseIpv4('.10')).toBeNull();
    expect(parseIpv4('')).toBeNull();
  });

  it('parses IPv4 CIDRs and checks containment accurately', () => {
    const parsed = parseIpv4Cidr('10.10.20.5/24');
    expect(parsed).toEqual({
      network: ((10 << 24) | (10 << 16) | (20 << 8)) >>> 0,
      prefix: 24,
      mask: 0xffffff00,
      raw: '10.10.20.0/24'
    });

    expect(parseIpv4Cidr('0.0.0.0/0')?.mask).toBe(0);
    expect(parseIpv4Cidr('10.0.0.1/32')?.mask).toBe(0xffffffff);
    expect(parseIpv4Cidr('10.0.0.0/33')).toBeNull();
    expect(parseIpv4Cidr('10.0.0.0/-1')).toBeNull();
    expect(parseIpv4Cidr('10.0.0.0/08')).toBeNull();
    expect(parseIpv4Cidr('10.0.0.0')).toBeNull();

    expect(isIpv4InCidr('10.10.20.1', '10.10.20.0/24')).toBe(true);
    expect(isIpv4InCidr('10.10.20.254', '10.10.20.0/24')).toBe(true);
    expect(isIpv4InCidr('10.10.21.1', '10.10.20.0/24')).toBe(false);
    expect(isIpv4InCidr('10.10.21.1', '10.10.20.0/23')).toBe(true);
    expect(isIpv4InCidr('10.10.20.5', '10.10.20.5/32')).toBe(true);
    expect(isIpv4InCidr('10.10.20.6', '10.10.20.5/32')).toBe(false);
    expect(isIpv4InCidr('fd00::1', '10.10.20.0/24')).toBe(false);
  });

  it('validates IPv4/IPv6 addresses and CIDRs', () => {
    expect(isValidIpAddress('10.0.0.1')).toBe(true);
    expect(isValidIpAddress('2001:db8::1')).toBe(true);
    expect(isValidIpAddress('::1')).toBe(true);
    expect(isValidIpAddress('fe80:0000:0000:0000:0202:b3ff:fe1e:8329')).toBe(true);
    expect(isValidIpAddress('::ffff:192.0.2.128')).toBe(true);
    expect(isValidIpAddress('2001:db8:::1')).toBe(false);
    expect(isValidIpAddress('2001::db8::1')).toBe(false);
    expect(isValidIpAddress('999.0.0.1')).toBe(false);
    expect(isValidIpAddress('.10')).toBe(false);

    expect(isValidCidr('192.168.10.0/24')).toBe(true);
    expect(isValidCidr('fd7a:115c:a1e0::/48')).toBe(true);
    expect(isValidCidr('2001:db8::/128')).toBe(true);
    expect(isValidCidr('2001:db8::/129')).toBe(false);
    expect(isValidCidr('192.168.10.0/33')).toBe(false);
    expect(isValidCidr('not-a-cidr')).toBe(false);
  });

  it('renumbers IPv4 addresses preserving host bits and rejects host overflow', () => {
    expect(renumberIpv4InCidr('10.10.20.5', '10.10.20.0/24', '10.20.30.0/24')).toBe('10.20.30.5');
    expect(renumberIpv4InCidr('10.10.20.1', '10.10.20.0/24', '10.10.40.0/23')).toBe('10.10.40.1');
    expect(renumberIpv4InCidr('10.10.20.42', '10.10.20.0/24', '10.10.20.0/25')).toBe('10.10.20.42');
    expect(renumberIpv4InCidr('10.10.20.200', '10.10.20.0/24', '10.10.20.0/25')).toBeNull();
    expect(renumberIpv4InCidr('10.10.99.5', '10.10.20.0/24', '10.20.30.0/24')).toBeNull();
    expect(renumberIpv4InCidr('fd00::1', '10.10.20.0/24', '10.20.30.0/24')).toBeNull();
  });

  it('checks tile containment and formats zone network badges', () => {
    const zone = { id: 'lan', from: { x: 4, y: 4 }, to: { x: 0, y: 0 } };
    expect(isTileInsideZone({ x: 0, y: 0 }, zone)).toBe(true);
    expect(isTileInsideZone({ x: 2, y: 3 }, zone)).toBe(true);
    expect(isTileInsideZone({ x: 5, y: 2 }, zone)).toBe(false);

    expect(formatZoneNetworkBadge({ vlanId: 20, cidr: '10.10.20.0/24' })).toBe(
      'VLAN 20 · 10.10.20.0/24'
    );
    expect(formatZoneNetworkBadge({ vlanId: 10 })).toBe('VLAN 10');
    expect(formatZoneNetworkBadge({ cidr: '192.168.1.0/24' })).toBe('192.168.1.0/24');
    expect(formatZoneNetworkBadge({ note: 'DMZ' })).toBeNull();
    expect(formatZoneNetworkBadge(undefined)).toBeNull();
  });

  it('cycles zone network badge edges clockwise', () => {
    expect(ZONE_NETWORK_BADGE_EDGES).toEqual([
      'bottom-right',
      'bottom-left',
      'top-left',
      'top-right'
    ]);
    expect(nextZoneNetworkBadgeEdge()).toBe('bottom-left');
    expect(nextZoneNetworkBadgeEdge('bottom-right')).toBe('bottom-left');
    expect(nextZoneNetworkBadgeEdge('bottom-left')).toBe('top-left');
    expect(nextZoneNetworkBadgeEdge('top-left')).toBe('top-right');
    expect(nextZoneNetworkBadgeEdge('top-right')).toBe('bottom-right');
  });
});

describe('network schema, commands, validation, import, and SVG (ADR-0015)', () => {
  it('parses network fields in diagramDocumentSchema and defaults overlays to []', () => {
    const empty = createEmptyDiagram('Network Test');
    expect(empty.overlays).toEqual([]);

    const parsed = diagramDocumentSchema.safeParse({
      schemaVersion: '2.0',
      title: 'Homelab',
      overlays: [{ id: 'tailscale', name: 'Tailscale', color: '#8b5cf6', cidr: '100.64.0.0/10' }],
      items: [
        {
          id: 'pve',
          name: 'Proxmox',
          ip: '10.10.20.10',
          subtitle: 'pve-01',
          overlays: ['tailscale']
        }
      ],
      views: [
        {
          id: 'main',
          name: 'Main',
          items: [{ id: 'pve', tile: { x: 1, y: 1 } }],
          zones: [
            {
              id: 'vlan20',
              from: { x: 0, y: 0 },
              to: { x: 4, y: 4 },
              label: 'Servers',
              network: { vlanId: 20, cidr: '10.10.20.0/24', gateway: '10.10.20.1', note: 'Core' }
            }
          ],
          connectors: [
            {
              id: 'c1',
              anchors: [
                { id: 'a1', ref: { tile: { x: 0, y: 0 } } },
                { id: 'a2', ref: { tile: { x: 1, y: 1 } } }
              ],
              category: 'tunnel',
              speed: '10G'
            }
          ]
        }
      ]
    });
    expect(parsed.success).toBe(true);

    const badVlan = diagramDocumentSchema.safeParse({
      schemaVersion: '2.0',
      title: 'Bad VLAN',
      views: [
        {
          id: 'main',
          name: 'Main',
          zones: [{ id: 'z1', from: { x: 0, y: 0 }, to: { x: 2, y: 2 }, network: { vlanId: 4095 } }]
        }
      ]
    });
    expect(badVlan.success).toBe(false);
  });

  it('supports set, preserve, and clear semantics plus overlay management and subnet renumbering', () => {
    const base = createEmptyDiagram('Lab');
    const { document: doc1 } = applyCommands(base, [
      {
        type: 'upsertOverlay',
        overlay: { id: 'tailscale', name: 'Tailscale', color: '#8b5cf6', cidr: '100.64.0.0/10' }
      },
      {
        type: 'upsertOverlay',
        overlay: { id: 'wg-home', name: 'WireGuard', color: '#10b981' }
      },
      {
        type: 'upsertZone',
        id: 'lan',
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        label: 'LAN',
        color: 'blue',
        network: { vlanId: 20, cidr: '10.10.20.0/24', gateway: '10.10.20.1', note: 'Servers' }
      },
      {
        type: 'upsertNode',
        id: 'nas',
        name: 'NAS',
        tile: { x: 1, y: 1 },
        ip: '10.10.20.20',
        subtitle: 'truenas',
        overlays: ['tailscale', 'wg-home', 'tailscale']
      },
      {
        type: 'upsertNode',
        id: 'ext',
        name: 'Remote VPS',
        tile: { x: 8, y: 8 },
        ip: '10.10.20.99',
        overlays: ['tailscale']
      },
      {
        type: 'connectNodes',
        id: 'link1',
        sourceItemId: 'nas',
        targetItemId: 'ext',
        category: 'tunnel',
        speed: '2.5G',
        description: 'VPN'
      }
    ]);

    // Deduplicated overlays
    expect(doc1.items.find((i) => i.id === 'nas')?.overlays).toEqual(['tailscale', 'wg-home']);

    // Preserve on undefined
    const { document: docPreserved } = applyCommands(doc1, [
      { type: 'upsertNode', id: 'nas', name: 'NAS Renamed', tile: { x: 1, y: 1 } },
      {
        type: 'upsertZone',
        id: 'lan',
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        label: 'LAN v2'
      },
      {
        type: 'connectNodes',
        id: 'link1',
        sourceItemId: 'nas',
        targetItemId: 'ext',
        description: 'VPN Updated'
      }
    ]);
    expect(docPreserved.items.find((i) => i.id === 'nas')?.ip).toBe('10.10.20.20');
    expect(docPreserved.items.find((i) => i.id === 'nas')?.subtitle).toBe('truenas');
    expect(docPreserved.items.find((i) => i.id === 'nas')?.overlays).toEqual([
      'tailscale',
      'wg-home'
    ]);
    expect(docPreserved.views[0]?.zones[0]?.network?.vlanId).toBe(20);
    expect(docPreserved.views[0]?.connectors[0]?.category).toBe('tunnel');
    expect(docPreserved.views[0]?.connectors[0]?.speed).toBe('2.5G');

    // Duplicate view preserves zone.network and connector category/speed
    const { document: docDup } = applyCommand(docPreserved, {
      type: 'upsertView',
      id: 'detail',
      name: 'Detail',
      duplicateFromViewId: 'main'
    });
    const dupView = docDup.views.find((v) => v.id === 'detail');
    expect(dupView?.zones[0]?.network).toEqual({
      vlanId: 20,
      cidr: '10.10.20.0/24',
      gateway: '10.10.20.1',
      note: 'Servers'
    });
    expect(dupView?.connectors[0]?.category).toBe('tunnel');
    expect(dupView?.connectors[0]?.speed).toBe('2.5G');

    // Renumber zone subnet atomically rewrites gateway & member node IPs only (not outside node)
    const { document: docRenumbered } = applyCommand(doc1, {
      type: 'renumberZoneSubnet',
      zoneId: 'lan',
      newCidr: '10.50.20.0/24'
    });
    expect(docRenumbered.views[0]?.zones[0]?.network?.cidr).toBe('10.50.20.0/24');
    expect(docRenumbered.views[0]?.zones[0]?.network?.gateway).toBe('10.50.20.1');
    expect(docRenumbered.items.find((i) => i.id === 'nas')?.ip).toBe('10.50.20.20');
    expect(docRenumbered.items.find((i) => i.id === 'ext')?.ip).toBe('10.10.20.99');

    // Remove overlay cleans stale references from nodes
    const { document: docNoTs } = applyCommand(docRenumbered, {
      type: 'removeOverlay',
      id: 'tailscale'
    });
    expect(docNoTs.overlays.map((o) => o.id)).toEqual(['wg-home']);
    expect(docNoTs.items.find((i) => i.id === 'nas')?.overlays).toEqual(['wg-home']);
    expect(docNoTs.items.find((i) => i.id === 'ext')?.overlays).toBeUndefined();

    // Clear on null
    const { document: docCleared } = applyCommands(docNoTs, [
      {
        type: 'upsertNode',
        id: 'nas',
        name: 'NAS',
        tile: { x: 1, y: 1 },
        ip: null,
        subtitle: null,
        overlays: null
      },
      {
        type: 'upsertZone',
        id: 'lan',
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        network: null
      },
      {
        type: 'connectNodes',
        id: 'link1',
        sourceItemId: 'nas',
        targetItemId: 'ext',
        category: null,
        speed: null
      }
    ]);
    const clearedNas = docCleared.items.find((i) => i.id === 'nas');
    expect(clearedNas?.ip).toBeUndefined();
    expect(clearedNas?.subtitle).toBeUndefined();
    expect(clearedNas?.overlays).toBeUndefined();
    expect(docCleared.views[0]?.zones[0]?.network).toBeUndefined();
    expect(docCleared.views[0]?.connectors[0]?.category).toBeUndefined();
    expect(docCleared.views[0]?.connectors[0]?.speed).toBeUndefined();
  });

  it('validates invalid CIDR, invalid IP, subnet mismatches, unknown overlays, and duplicate overlay IDs', () => {
    const doc = createEmptyDiagram('Validation Test');
    doc.overlays = [
      { id: 'mesh', name: 'Mesh 1', cidr: 'bad-cidr' },
      { id: 'mesh', name: 'Mesh Dup' }
    ];
    doc.items = [
      {
        id: 'n1',
        name: 'Inside Bad IP',
        icon: 'core:server',
        ip: '10.99.0.5',
        overlays: ['missing-overlay']
      },
      { id: 'n2', name: 'Malformed IP', icon: 'core:server', ip: '999.1.2.3' },
      { id: 'n3', name: 'Shorthand Host', icon: 'core:server', ip: '.10' }
    ];
    doc.views[0] = {
      id: 'main',
      name: 'Main',
      items: [
        { id: 'n1', tile: { x: 1, y: 1 } },
        { id: 'n2', tile: { x: 2, y: 1 } },
        { id: 'n3', tile: { x: 3, y: 1 } }
      ],
      zones: [
        {
          id: 'z-ok',
          from: { x: 0, y: 0 },
          to: { x: 4, y: 4 },
          network: { vlanId: 10, cidr: '10.10.10.0/24', gateway: '10.20.30.1' }
        },
        {
          id: 'z-bad',
          from: { x: 6, y: 0 },
          to: { x: 8, y: 2 },
          network: { cidr: '10.10.10.0/99', gateway: 'not-an-ip' }
        }
      ],
      connectors: [],
      textBoxes: []
    };

    const issues = validateDiagram(doc);
    expect(issues.some((i) => i.code === 'DUPLICATE_ID' && i.elementId === 'mesh')).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'INVALID_CIDR' && i.severity === 'error' && i.elementId === 'mesh'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'INVALID_CIDR' && i.severity === 'error' && i.elementId === 'z-bad'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'INVALID_IP' && i.severity === 'warning' && i.elementId === 'n2'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'INVALID_IP' && i.severity === 'warning' && i.elementId === 'z-bad'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'IP_OUTSIDE_ZONE_CIDR' && i.severity === 'warning' && i.elementId === 'n1'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.code === 'IP_OUTSIDE_ZONE_CIDR' && i.severity === 'warning' && i.elementId === 'z-ok'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) => i.code === 'UNKNOWN_OVERLAY' && i.severity === 'warning' && i.elementId === 'n1'
      )
    ).toBe(true);
    // Host shorthand `.10` is accepted without INVALID_IP warning
    expect(issues.some((i) => i.code === 'INVALID_IP' && i.elementId === 'n3')).toBe(false);
  });

  it('imports Compose network IPAM subnet and gateway onto zone.network', () => {
    const compose = `
name: ipam-lab
networks:
  backend:
    ipam:
      config:
        - subnet: 172.28.0.0/16
          gateway: 172.28.0.1
services:
  api:
    image: node:22-alpine
    networks:
      - backend
  db:
    image: postgres:16
    networks:
      - backend
`;
    const result = importInfrastructure({ content: compose }, { format: 'compose' });
    const backendZone = result.document.views[0]?.zones.find((z) => z.label === 'backend');
    expect(backendZone?.network).toEqual({
      cidr: '172.28.0.0/16',
      gateway: '172.28.0.1'
    });
  });

  it('renders zone network badge, node sub-label, overlay dots, overlay legend, and connector speed in SVG', () => {
    const { document } = applyCommands(createEmptyDiagram('Homelab SVG'), [
      {
        type: 'upsertOverlay',
        overlay: { id: 'tailscale', name: 'Tailscale', color: '#8b5cf6', cidr: '100.64.0.0/10' }
      },
      {
        type: 'upsertZone',
        id: 'vlan20',
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        color: 'blue',
        label: 'Servers',
        network: { vlanId: 20, cidr: '10.10.20.0/24', gateway: '10.10.20.1' }
      },
      {
        type: 'upsertNode',
        id: 'pve',
        name: 'Proxmox',
        tile: { x: 1, y: 1 },
        ip: '10.10.20.10',
        subtitle: 'pve-01',
        overlays: ['tailscale']
      },
      {
        type: 'upsertNode',
        id: 'nas',
        name: 'NAS',
        tile: { x: 3, y: 1 },
        ip: '10.10.20.20'
      },
      {
        type: 'connectNodes',
        id: 'uplink',
        sourceItemId: 'pve',
        targetItemId: 'nas',
        category: 'storage',
        speed: '10G',
        description: 'NFS'
      }
    ]);

    const svg = exportDiagramToSvg(document, { theme: 'dark', padding: 48 });
    expect(svg).toContain('class="zone-network-badge"');
    expect(svg).toContain('fill-opacity="0.78"');
    expect(svg).toContain('VLAN 20 · 10.10.20.0/24');
    expect(svg).toContain('matrix(0.86, -0.43, 0.86, 0.43');
    expect(svg).toContain('class="node-sublabel"');
    expect(svg).toContain('10.10.20.10 · pve-01');
    expect(svg).toContain('class="node-overlays"');
    expect(svg).toContain('data-overlay-id="tailscale"');
    expect(svg).toContain('class="overlay-legend"');
    expect(svg).toContain('Tailscale (100.64.0.0/10)');
    expect(svg).toContain('data-category="storage"');
    expect(svg).toContain('data-speed="10G"');
    expect(svg).toContain('NFS · 10G');
    expect(svg).toContain('font-size="10"');
    expect(svg).toContain('rx="8.5"');

    // Verify overlay-legend is anchored in the bottom-left corner of the SVG viewBox.
    const viewBox = /viewBox="([^"]+)"/.exec(svg)?.[1]?.split(' ').map(Number);
    const legendRect = /<g class="overlay-legend"><rect x="([^"]+)" y="([^"]+)"/.exec(svg);
    expect(viewBox).toHaveLength(4);
    expect(legendRect).not.toBeNull();
    const [vx = 0, vy = 0, vw = 0, vh = 0] = viewBox ?? [];
    const legendX = Number(legendRect?.[1]);
    const legendY = Number(legendRect?.[2]);
    expect(legendX).toBeCloseTo(vx + 48, 1);
    expect(legendX).toBeLessThan(vx + vw / 2);
    expect(legendY).toBeGreaterThan(vy + vh / 2);
  });

  it('renders zone network badges upright along all four badgeEdge positions', () => {
    const cases = [
      {
        id: 'z-default',
        badgeEdge: undefined,
        expectedEdge: 'bottom-right',
        matrixPrefix: 'matrix(0.86, -0.43, 0.86, 0.43',
        textY: '-7'
      },
      {
        id: 'z-br',
        badgeEdge: 'bottom-right' as const,
        expectedEdge: 'bottom-right',
        matrixPrefix: 'matrix(0.86, -0.43, 0.86, 0.43',
        textY: '-7'
      },
      {
        id: 'z-bl',
        badgeEdge: 'bottom-left' as const,
        expectedEdge: 'bottom-left',
        matrixPrefix: 'matrix(0.86, 0.43, -0.86, 0.43',
        textY: '-7'
      },
      {
        id: 'z-tl',
        badgeEdge: 'top-left' as const,
        expectedEdge: 'top-left',
        matrixPrefix: 'matrix(0.86, -0.43, 0.86, 0.43',
        textY: '14'
      },
      {
        id: 'z-tr',
        badgeEdge: 'top-right' as const,
        expectedEdge: 'top-right',
        matrixPrefix: 'matrix(0.86, 0.43, -0.86, 0.43',
        textY: '14'
      }
    ];

    for (const c of cases) {
      const { document } = applyCommand(createEmptyDiagram(`Badge ${c.id}`), {
        type: 'upsertZone',
        id: c.id,
        from: { x: 0, y: 0 },
        to: { x: 4, y: 4 },
        label: 'Test',
        network: {
          vlanId: 10,
          cidr: '10.10.10.0/24',
          ...(c.badgeEdge ? { badgeEdge: c.badgeEdge } : {})
        }
      });

      const svg = exportDiagramToSvg(document);
      expect(svg).toContain(`data-badge-edge="${c.expectedEdge}"`);
      expect(svg).toContain(c.matrixPrefix);
      expect(svg).toContain(
        `<text x="0" y="${c.textY}" text-anchor="middle" data-badge-edge="${c.expectedEdge}"`
      );
    }
  });
});
