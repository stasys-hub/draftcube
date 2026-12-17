import { describe, expect, it } from 'vitest';
import {
  createEmptyDiagram,
  DEFAULT_COLORS,
  diagramDocumentSchema,
  exportDiagramJsonSchema,
  importLegacyV1Diagram,
  SCHEMA_VERSION
} from '../index.js';

describe('schema and legacy v1 adapter', () => {
  it('creates a valid empty v2 diagram with default colors and main view', () => {
    const doc = createEmptyDiagram('Architecture Overview', 'arch-1');
    expect(doc.schemaVersion).toBe(SCHEMA_VERSION);
    expect(doc.id).toBe('arch-1');
    expect(doc.title).toBe('Architecture Overview');
    expect(doc.colors).toEqual(DEFAULT_COLORS);
    expect(doc.views).toHaveLength(1);
    expect(doc.views[0]?.id).toBe('main');
    expect(diagramDocumentSchema.safeParse(doc).success).toBe(true);
  });

  it('rejects unsafe diagram IDs that could allow path traversal', () => {
    expect(() => createEmptyDiagram('Bad', '../etc/passwd')).toThrow();
    const parsed = diagramDocumentSchema.safeParse({
      schemaVersion: SCHEMA_VERSION,
      id: '../secret',
      title: 'Test',
      views: [{ id: 'main', name: 'Main' }]
    });
    expect(parsed.success).toBe(false);
  });

  it('exports a valid JSON Schema object from Zod v4', () => {
    const jsonSchema = exportDiagramJsonSchema();
    expect(jsonSchema).toBeTypeOf('object');
    expect(jsonSchema.type).toBe('object');
    expect(jsonSchema.properties).toBeDefined();
    const props = jsonSchema.properties as Record<string, unknown>;
    expect(props.schemaVersion).toBeDefined();
    expect(props.title).toBeDefined();
    expect(props.views).toBeDefined();
  });

  it('converts a legacy v1 diagram with icons, rectangles, showArrow, and textBoxes into v2', () => {
    const legacy = {
      version: '1.0',
      title: 'Legacy Cloud System',
      description: 'Imported from v1',
      colors: [{ id: 'c1', value: '#3b82f6' }],
      icons: [
        {
          id: 'custom-gw',
          name: 'Gateway Icon',
          url: 'data:image/svg+xml;utf8,<svg/>',
          isIsometric: false,
          collection: 'legacy'
        },
        {
          id: 'empty-url-icon',
          name: 'Empty',
          url: ''
        }
      ],
      items: [
        { id: 'n1', name: 'API', icon: 'core:gateway', description: 'Entry' },
        { id: 'n2', name: 'DB' }
      ],
      views: [
        {
          id: 'v1',
          name: 'Overview',
          items: [
            { id: 'n1', tile: { x: 4, y: -2 }, labelHeight: 120 },
            { id: 'n2', tile: { x: 8, y: 2 } }
          ],
          rectangles: [{ id: 'rect1', from: { x: 10, y: 5 }, to: { x: 1, y: -4 }, color: 'c1' }],
          connectors: [
            {
              id: 'conn1',
              color: 'c1',
              style: 'DASHED',
              showArrow: false,
              anchors: [
                { id: 'a1', ref: { item: 'n1' } },
                { id: 'a2', ref: { tile: { x: 6, y: 0 } } },
                { id: 'a3', ref: { item: 'n2' } }
              ]
            },
            {
              id: 'conn2',
              showArrow: true,
              anchors: [
                { id: 'b1', ref: { item: 'n1' } },
                { id: 'b2', ref: { item: 'n2' } }
              ]
            }
          ],
          textBoxes: [
            { id: 'tb1', tile: { x: 0, y: 0 }, content: 'Note', fontSize: 18, orientation: 'Y' }
          ]
        }
      ]
    };

    const v2 = importLegacyV1Diagram(legacy);
    expect(v2.schemaVersion).toBe('2.0');
    expect(v2.title).toBe('Legacy Cloud System');
    expect(v2.customIcons).toHaveLength(1);
    expect(v2.customIcons[0]?.id).toBe('custom-gw');
    expect(v2.items[1]?.icon).toBe('core:server');

    const view = v2.views[0];
    expect(view?.zones).toHaveLength(1);
    expect(view?.zones[0]).toEqual({
      id: 'rect1',
      from: { x: 1, y: -4 },
      to: { x: 10, y: 5 },
      color: 'c1'
    });
    expect(view?.connectors[0]?.direction).toBe('NONE');
    expect(view?.connectors[0]?.style).toBe('DASHED');
    expect(view?.connectors[1]?.direction).toBe('FORWARD');
    expect(view?.textBoxes[0]?.orientation).toBe('Y');
    expect(diagramDocumentSchema.safeParse(v2).success).toBe(true);
  });

  it('rejects non-object legacy payloads', () => {
    expect(() => importLegacyV1Diagram(null)).toThrow();
    expect(() => importLegacyV1Diagram(['not', 'an', 'object'])).toThrow();
    expect(() => importLegacyV1Diagram('invalid')).toThrow();
  });
});
