import { describe, expect, it } from 'vitest';
import { applyCommands } from '../commands.js';
import { createEmptyDiagram } from '../schema/diagram.js';
import { validateDiagram } from '../validation.js';

describe('validateDiagram', () => {
  it('returns zero issues for a valid diagram with built-in and custom icons', () => {
    const base = createEmptyDiagram('Clean System');
    const { document } = applyCommands(base, [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:db',
          name: 'Custom DB',
          url: 'data:image/png;base64,AAAA',
          isIsometric: true,
          collection: 'custom'
        }
      },
      { type: 'upsertNode', id: 'gw', name: 'Gateway', icon: 'core:gateway', tile: { x: 0, y: 0 } },
      { type: 'upsertNode', id: 'db', name: 'Database', icon: 'custom:db', tile: { x: 3, y: 0 } },
      { type: 'upsertZone', id: 'z1', from: { x: -1, y: -1 }, to: { x: 4, y: 1 }, color: 'blue' },
      { type: 'connectNodes', id: 'c1', sourceItemId: 'gw', targetItemId: 'db', color: '#10b981' }
    ]);

    expect(validateDiagram(document)).toEqual([]);
  });

  it('reports SCHEMA_INVALID for malformed payloads', () => {
    const issues = validateDiagram({ title: '' });
    expect(issues.some((i) => i.code === 'SCHEMA_INVALID' && i.severity === 'error')).toBe(true);
  });

  it('detects duplicate IDs across items, views, colors, zones, connectors, and textBoxes', () => {
    const doc = createEmptyDiagram('Duplicates');
    doc.colors.push({ id: 'blue', value: '#000000' });
    doc.items.push(
      { id: 'n1', name: 'A', icon: 'core:server' },
      { id: 'n1', name: 'B', icon: 'core:server' }
    );
    const view = doc.views[0];
    if (view) {
      view.items.push({ id: 'n1', tile: { x: 0, y: 0 } }, { id: 'n1', tile: { x: 1, y: 0 } });
      view.zones.push(
        { id: 'z1', from: { x: 0, y: 0 }, to: { x: 2, y: 2 } },
        { id: 'z1', from: { x: 3, y: 3 }, to: { x: 5, y: 5 } }
      );
      view.textBoxes.push(
        { id: 'tb1', tile: { x: 0, y: 3 }, content: 'One', fontSize: 16, orientation: 'X' },
        { id: 'tb1', tile: { x: 1, y: 3 }, content: 'Two', fontSize: 16, orientation: 'X' }
      );
    }
    doc.views.push({
      id: 'main',
      name: 'Dup View',
      items: [],
      zones: [],
      connectors: [],
      textBoxes: []
    });

    const dupIssues = validateDiagram(doc).filter((i) => i.code === 'DUPLICATE_ID');
    expect(dupIssues.length).toBeGreaterThanOrEqual(5);
    expect(dupIssues.every((i) => i.severity === 'error')).toBe(true);
  });

  it('detects missing node refs, missing connector targets, self-loops, tile collisions, unknown colors, and unknown icons', () => {
    const doc = createEmptyDiagram('Issues');
    doc.items.push(
      { id: 'n1', name: 'Node 1', icon: 'unknown:widget' },
      { id: 'n2', name: 'Node 2', icon: 'core:server' }
    );

    const view = doc.views[0];
    if (view) {
      view.items.push(
        { id: 'n1', tile: { x: 2, y: 2 } },
        { id: 'n2', tile: { x: 2, y: 2 } },
        { id: 'dangling-node', tile: { x: 4, y: 2 } }
      );
      view.zones.push({
        id: 'z1',
        from: { x: 0, y: 0 },
        to: { x: 5, y: 5 },
        color: 'nonexistent-color'
      });
      view.connectors.push(
        {
          id: 'c-missing',
          width: 10,
          style: 'SOLID',
          direction: 'FORWARD',
          color: 'bad-conn-color',
          anchors: [
            { id: 'a1', ref: { item: 'n1' } },
            { id: 'a2', ref: { item: 'ghost' } }
          ]
        },
        {
          id: 'c-self',
          width: 10,
          style: 'SOLID',
          direction: 'FORWARD',
          anchors: [
            { id: 's1', ref: { item: 'n1' } },
            { id: 's2', ref: { item: 'n1' } }
          ]
        }
      );
    }

    const issues = validateDiagram(doc);
    const codes = new Set(issues.map((i) => `${i.code}:${i.severity}`));

    expect(codes.has('UNKNOWN_ICON:warning')).toBe(true);
    expect(codes.has('MISSING_NODE_ITEM:error')).toBe(true);
    expect(codes.has('NODE_TILE_COLLISION:warning')).toBe(true);
    expect(codes.has('UNKNOWN_COLOR:warning')).toBe(true);
    expect(codes.has('MISSING_CONNECTOR_TARGET:error')).toBe(true);
    expect(codes.has('CONNECTOR_SELF_LOOP:warning')).toBe(true);

    const unknownColorIssues = issues.filter((i) => i.code === 'UNKNOWN_COLOR');
    expect(unknownColorIssues).toHaveLength(2);
    for (const issue of unknownColorIssues) {
      expect(issue.message).toContain('blue');
      expect(issue.message).toContain('slate');
      expect(issue.message).toContain('#hex');
    }
  });

  it('warns when wide textBoxes overlap nodes or neighboring zones and when elevated labels cross into neighboring zones', () => {
    const base = createEmptyDiagram('Visual Overlap');
    const { document } = applyCommands(base, [
      {
        type: 'upsertZone',
        id: 'top-zone',
        from: { x: 0, y: 0 },
        to: { x: 3, y: 3 },
        color: 'blue',
        label: 'Top Zone'
      },
      {
        type: 'upsertZone',
        id: 'bottom-zone',
        from: { x: 4, y: 4 },
        to: { x: 6, y: 6 },
        color: 'emerald',
        label: 'Bottom Zone'
      },
      {
        type: 'upsertNode',
        id: 'srv-1',
        name: 'App Server',
        icon: 'core:server',
        tile: { x: 5, y: 5 },
        labelHeight: 160
      },
      {
        type: 'upsertTextBox',
        id: 'wide-note',
        tile: { x: 4, y: 2 },
        content: 'Very Wide Architecture Annotation Pill That Extends Into Neighboring Zone',
        fontSize: 18
      }
    ]);

    const issues = validateDiagram(document);
    expect(
      issues.some(
        (i) =>
          i.code === 'LABEL_CROSSES_ZONE' && i.severity === 'warning' && i.elementId === 'srv-1'
      )
    ).toBe(true);
    expect(
      issues.some(
        (i) =>
          i.code === 'TEXTBOX_OVERLAP' && i.severity === 'warning' && i.elementId === 'wide-note'
      )
    ).toBe(true);
  });
});
