import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createEmptyDiagram, STARTER_TEMPLATES } from '@draftcube/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalDirectoryBackend } from '../backend.js';
import { createDraftcubeMcpServer } from '../server.js';

const parseToolJson = <T>(result: Awaited<ReturnType<Client['callTool']>>): T => {
  expect(result.isError).not.toBe(true);
  const content = result.content as Array<{ type: string; text?: string }>;
  const first = content[0];
  expect(first?.type).toBe('text');
  expect(typeof first?.text).toBe('string');
  return JSON.parse(first?.text ?? '{}') as T;
};

describe('Draftcube MCP Server end-to-end', () => {
  let tempDir: string;
  let backend: LocalDirectoryBackend;
  let client: Client;
  let closePair: () => Promise<void>;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'draftcube-mcp-e2e-'));
    backend = new LocalDirectoryBackend(tempDir);

    const server = createDraftcubeMcpServer({ backend });
    client = new Client({ name: 'draftcube-test-client', version: '1.0.0' });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    closePair = async () => {
      await Promise.all([client.close(), server.close()]);
    };
  });

  afterEach(async () => {
    await closePair();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('registers all 21 expected tools, 4 resources, and 2 prompts', async () => {
    const { tools } = await client.listTools();
    const toolNames = tools.map((tool) => tool.name).sort();
    expect(toolNames).toHaveLength(21);
    expect(toolNames).toEqual([
      'apply_template',
      'auto_layout',
      'batch_commands',
      'connect_nodes',
      'create_diagram',
      'delete_diagram',
      'export_png',
      'export_svg',
      'get_diagram',
      'import_infrastructure',
      'list_diagrams',
      'list_templates',
      'manage_overlay',
      'manage_view',
      'remove_elements',
      'search_icons',
      'upsert_custom_icon',
      'upsert_node',
      'upsert_textbox',
      'upsert_zone',
      'validate_diagram'
    ]);

    const { resources } = await client.listResources();
    const resourceUris = resources.map((resource) => resource.uri).sort();
    expect(resourceUris).toEqual(['icons://catalog', 'templates://catalog']);

    const { resourceTemplates } = await client.listResourceTemplates();
    const templates = resourceTemplates.map((template) => template.uriTemplate).sort();
    expect(templates).toEqual(['diagram://{id}', 'diagram://{id}/svg']);

    const { prompts } = await client.listPrompts();
    const promptNames = prompts.map((prompt) => prompt.name).sort();
    expect(promptNames).toEqual(['design_architecture', 'review_diagram']);
  });

  it('executes the full diagram authoring workflow and reads MCP resources', async () => {
    // 1. create_diagram -> list_diagrams
    const created = parseToolJson<{ id: string; revision: number; title: string }>(
      await client.callTool({
        name: 'create_diagram',
        arguments: {
          id: 'prod-arch',
          title: 'Production Architecture',
          description: 'End-to-end test architecture'
        }
      })
    );
    expect(created).toMatchObject({
      id: 'prod-arch',
      revision: 1,
      title: 'Production Architecture'
    });

    const listed = parseToolJson<{ diagrams: Array<{ id: string; title: string }>; count: number }>(
      await client.callTool({ name: 'list_diagrams', arguments: {} })
    );
    expect(listed.count).toBe(1);
    expect(listed.diagrams[0]?.id).toBe('prod-arch');

    // 2. search_icons
    const iconResults = parseToolJson<{ icons: Array<{ id: string }>; count: number }>(
      await client.callTool({
        name: 'search_icons',
        arguments: { query: 'database', category: 'data' }
      })
    );
    expect(iconResults.count).toBeGreaterThan(0);
    expect(iconResults.icons.some((icon) => icon.id === 'core:database')).toBe(true);

    // 3. upsert_zone
    const zoneResult = parseToolJson<{ revision: number; zoneId: string }>(
      await client.callTool({
        name: 'upsert_zone',
        arguments: {
          diagramId: 'prod-arch',
          id: 'vpc-prod',
          from: { x: 0, y: 0 },
          to: { x: 6, y: 6 },
          color: 'blue',
          label: 'Production VPC'
        }
      })
    );
    expect(zoneResult).toMatchObject({ revision: 2, zoneId: 'vpc-prod' });

    // 4. upsert_node with zoneId, relativeTo, and explicit tile
    const apiNode = parseToolJson<{ nodeId: string; tile: { x: number; y: number } }>(
      await client.callTool({
        name: 'upsert_node',
        arguments: {
          diagramId: 'prod-arch',
          id: 'api-server',
          name: 'API Server',
          icon: 'core:server',
          zoneId: 'vpc-prod'
        }
      })
    );
    expect(apiNode.nodeId).toBe('api-server');
    expect(apiNode.tile.x).toBeGreaterThanOrEqual(0);
    expect(apiNode.tile.y).toBeGreaterThanOrEqual(0);

    const dbNode = parseToolJson<{ nodeId: string; tile: { x: number; y: number } }>(
      await client.callTool({
        name: 'upsert_node',
        arguments: {
          diagramId: 'prod-arch',
          id: 'primary-db',
          name: 'Primary DB',
          icon: 'core:database',
          relativeTo: { nodeId: 'api-server', direction: 'east', gap: 2 }
        }
      })
    );
    expect(dbNode.tile).toEqual({ x: apiNode.tile.x + 2, y: apiNode.tile.y });

    const gatewayNode = parseToolJson<{ nodeId: string; tile: { x: number; y: number } }>(
      await client.callTool({
        name: 'upsert_node',
        arguments: {
          diagramId: 'prod-arch',
          id: 'edge-gw',
          name: 'API Gateway',
          icon: 'core:gateway',
          tile: { x: -3, y: 0 }
        }
      })
    );
    expect(gatewayNode.tile).toEqual({ x: -3, y: 0 });

    // 5. connect_nodes
    const conn1 = parseToolJson<{ connectorId: string; revision: number }>(
      await client.callTool({
        name: 'connect_nodes',
        arguments: {
          diagramId: 'prod-arch',
          id: 'conn-gw-api',
          sourceItemId: 'edge-gw',
          targetItemId: 'api-server',
          style: 'SOLID',
          direction: 'FORWARD',
          description: 'HTTPS',
          animated: true
        }
      })
    );
    expect(conn1.connectorId).toBe('conn-gw-api');

    await client.callTool({
      name: 'connect_nodes',
      arguments: {
        diagramId: 'prod-arch',
        id: 'conn-api-db',
        sourceItemId: 'api-server',
        targetItemId: 'primary-db',
        style: 'DASHED'
      }
    });

    // 6. auto_layout
    const layoutResult = parseToolJson<{ id: string; strategy: string; revision: number }>(
      await client.callTool({
        name: 'auto_layout',
        arguments: { diagramId: 'prod-arch', strategy: 'zone-grouped' }
      })
    );
    expect(layoutResult.strategy).toBe('zone-grouped');

    // 7. validate_diagram
    const validation = parseToolJson<{
      valid: boolean;
      errorCount: number;
      issues: Array<{ severity: string }>;
    }>(
      await client.callTool({
        name: 'validate_diagram',
        arguments: { diagramId: 'prod-arch' }
      })
    );
    expect(validation.valid).toBe(true);
    expect(validation.errorCount).toBe(0);

    // 8. export_svg (including projectFlatIcons and showNodeDescriptions options)
    const svgResult = parseToolJson<{ id: string; svg: string }>(
      await client.callTool({
        name: 'export_svg',
        arguments: {
          diagramId: 'prod-arch',
          theme: 'dark',
          projectFlatIcons: false,
          showNodeDescriptions: false
        }
      })
    );
    expect(svgResult.svg).toContain('<svg');
    expect(svgResult.svg).toContain('</svg>');
    expect(svgResult.svg).toContain('Production Architecture');
    expect(svgResult.svg).toContain('data-animated="true"');
    expect(svgResult.svg).toContain('draftcube-flow-forward');

    // 10a. Reading icons://catalog and templates://catalog resources
    const catalogRes = await client.readResource({ uri: 'icons://catalog' });
    const catalogText = (catalogRes.contents[0] as { text?: string } | undefined)?.text ?? '{}';
    const catalog = JSON.parse(catalogText) as {
      coreIcons: Array<{ id: string }>;
      installedPacks: unknown[];
    };
    expect(catalog.coreIcons.some((icon) => icon.id === 'core:server')).toBe(true);
    expect(catalog.installedPacks).toEqual([]);

    const templatesRes = await client.readResource({ uri: 'templates://catalog' });
    const templatesText = (templatesRes.contents[0] as { text?: string } | undefined)?.text ?? '[]';
    const parsedTemplates = JSON.parse(templatesText) as Array<{ id: string }>;
    expect(parsedTemplates).toHaveLength(STARTER_TEMPLATES.length);
    expect(parsedTemplates.some((tpl) => tpl.id === 'microservices')).toBe(true);

    // 10b. Reading diagram://{id}/svg resource
    const svgResource = await client.readResource({ uri: 'diagram://prod-arch/svg' });
    const svgResourceContent = svgResource.contents[0] as { mimeType?: string; text?: string };
    expect(svgResourceContent.mimeType).toBe('image/svg+xml');
    expect(svgResourceContent.text).toContain('<svg');

    // 9. remove_elements -> delete_diagram
    await client.callTool({
      name: 'remove_elements',
      arguments: {
        diagramId: 'prod-arch',
        connectorIds: ['conn-api-db'],
        nodeIds: ['primary-db']
      }
    });

    const afterRemove = parseToolJson<{
      document: {
        items: Array<{ id: string }>;
        views: Array<{ connectors: Array<{ id: string }> }>;
      };
    }>(
      await client.callTool({
        name: 'get_diagram',
        arguments: { id: 'prod-arch' }
      })
    );
    expect(afterRemove.document.items.some((item) => item.id === 'primary-db')).toBe(false);
    expect(
      afterRemove.document.views[0]?.connectors.some((conn) => conn.id === 'conn-api-db')
    ).toBe(false);

    const deleted = parseToolJson<{ id: string; deleted: boolean }>(
      await client.callTool({
        name: 'delete_diagram',
        arguments: { id: 'prod-arch' }
      })
    );
    expect(deleted).toEqual({ id: 'prod-arch', deleted: true });

    const finalList = parseToolJson<{ count: number }>(
      await client.callTool({ name: 'list_diagrams', arguments: {} })
    );
    expect(finalList.count).toBe(0);
  });

  it('strips base64 custom icon payloads in diagram://{id} resource and default get_diagram', async () => {
    const doc = createEmptyDiagram('Custom Icon Diagram', 'custom-icons-doc');
    const largeBase64Url = `data:image/svg+xml;base64,${'A'.repeat(400)}`;
    doc.customIcons.push({
      id: 'custom:logo',
      name: 'Company Logo',
      url: largeBase64Url,
      isIsometric: true,
      collection: 'custom'
    });
    await backend.createDiagram({
      id: 'custom-icons-doc',
      title: 'Custom Icon Diagram',
      document: doc
    });

    const resource = await client.readResource({ uri: 'diagram://custom-icons-doc' });
    const resourceText = (resource.contents[0] as { text?: string } | undefined)?.text ?? '{}';
    const parsedResource = JSON.parse(resourceText) as {
      summary: { customIconCount: number };
      document: { customIcons: Array<{ id: string; url: string }> };
    };
    expect(parsedResource.summary.customIconCount).toBe(1);
    expect(parsedResource.document.customIcons[0]?.url).toBe('<custom-asset>');

    const strippedTool = parseToolJson<{
      document: { customIcons: Array<{ url: string }> };
    }>(
      await client.callTool({
        name: 'get_diagram',
        arguments: { id: 'custom-icons-doc' }
      })
    );
    expect(strippedTool.document.customIcons[0]?.url).toBe('<custom-asset>');

    const fullTool = parseToolJson<{
      document: { customIcons: Array<{ url: string }> };
    }>(
      await client.callTool({
        name: 'get_diagram',
        arguments: { id: 'custom-icons-doc', includeCustomIconData: true }
      })
    );
    expect(fullTool.document.customIcons[0]?.url).toBe(largeBase64Url);
  });

  it('rejects ambiguous or missing node placement modes', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'placement-check', title: 'Placement Check' }
    });

    const missingPlacement = await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'placement-check',
        id: 'node-1',
        name: 'Orphan Node'
      }
    });
    expect(missingPlacement.isError).toBe(true);

    const conflictingPlacement = await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'placement-check',
        id: 'node-1',
        name: 'Conflicted Node',
        tile: { x: 1, y: 1 },
        zoneId: 'some-zone'
      }
    });
    expect(conflictingPlacement.isError).toBe(true);
  });

  it('supports list_templates and apply_template for both new diagrams and existing views', async () => {
    const listed = parseToolJson<{ templates: Array<{ id: string }>; count: number }>(
      await client.callTool({ name: 'list_templates', arguments: {} })
    );
    expect(listed.count).toBe(STARTER_TEMPLATES.length);
    expect(listed.templates.some((tpl) => tpl.id === 'microservices')).toBe(true);

    // Create a brand new diagram from template
    const createdFromTemplate = parseToolJson<{
      id: string;
      revision: number;
      templateId: string;
      summary: { nodeCount: number; zoneCount: number; connectorCount: number };
    }>(
      await client.callTool({
        name: 'apply_template',
        arguments: {
          templateId: 'microservices',
          title: 'My Microservices Platform'
        }
      })
    );
    expect(createdFromTemplate.revision).toBe(1);
    expect(createdFromTemplate.templateId).toBe('microservices');
    expect(createdFromTemplate.summary.nodeCount).toBeGreaterThan(0);
    expect(createdFromTemplate.summary.zoneCount).toBeGreaterThan(0);
    expect(createdFromTemplate.summary.connectorCount).toBeGreaterThan(0);

    // Apply a different template onto a second view of an existing diagram
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'multi-tpl', title: 'Multi Template Diagram' }
    });
    await client.callTool({
      name: 'manage_view',
      arguments: {
        diagramId: 'multi-tpl',
        action: 'upsert',
        viewId: 'rag-view',
        name: 'AI RAG View'
      }
    });

    const appliedToView = parseToolJson<{
      id: string;
      revision: number;
      viewId: string;
      templateId: string;
      summary: { viewCount: number; nodeCount: number };
    }>(
      await client.callTool({
        name: 'apply_template',
        arguments: {
          templateId: 'ai-rag-stack',
          diagramId: 'multi-tpl',
          viewId: 'rag-view'
        }
      })
    );
    expect(appliedToView.id).toBe('multi-tpl');
    expect(appliedToView.viewId).toBe('rag-view');
    expect(appliedToView.templateId).toBe('ai-rag-stack');
    expect(appliedToView.summary.viewCount).toBe(2);
    expect(appliedToView.summary.nodeCount).toBeGreaterThan(0);
  });

  it('manages views (create, rename, duplicate, remove) and prevents removing the last view', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'views-doc', title: 'Views Doc' }
    });
    await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'views-doc',
        id: 'svc-a',
        name: 'Service A',
        tile: { x: 2, y: 2 }
      }
    });

    // Create secondary view
    const createdView = parseToolJson<{
      revision: number;
      views: Array<{ id: string; name: string }>;
    }>(
      await client.callTool({
        name: 'manage_view',
        arguments: {
          diagramId: 'views-doc',
          action: 'upsert',
          viewId: 'dr-view',
          name: 'Disaster Recovery'
        }
      })
    );
    expect(createdView.views).toEqual([
      { id: 'main', name: 'Main' },
      { id: 'dr-view', name: 'Disaster Recovery' }
    ]);

    // Rename view
    const renamedView = parseToolJson<{ views: Array<{ id: string; name: string }> }>(
      await client.callTool({
        name: 'manage_view',
        arguments: {
          diagramId: 'views-doc',
          action: 'upsert',
          viewId: 'dr-view',
          name: 'DR Failover'
        }
      })
    );
    expect(renamedView.views).toEqual([
      { id: 'main', name: 'Main' },
      { id: 'dr-view', name: 'DR Failover' }
    ]);

    // Duplicate main view
    const duplicated = parseToolJson<{ views: Array<{ id: string; name: string }> }>(
      await client.callTool({
        name: 'manage_view',
        arguments: {
          diagramId: 'views-doc',
          action: 'upsert',
          viewId: 'main-copy',
          name: 'Main Copy',
          duplicateFromViewId: 'main'
        }
      })
    );
    expect(duplicated.views).toHaveLength(3);

    const fetched = parseToolJson<{
      document: { views: Array<{ id: string; items: Array<{ id: string }> }> };
    }>(await client.callTool({ name: 'get_diagram', arguments: { id: 'views-doc' } }));
    const copyView = fetched.document.views.find((v) => v.id === 'main-copy');
    expect(copyView?.items.some((item) => item.id === 'svc-a')).toBe(true);

    // Remove extra views
    await client.callTool({
      name: 'manage_view',
      arguments: { diagramId: 'views-doc', action: 'remove', viewId: 'dr-view' }
    });
    const afterRemove = parseToolJson<{ views: Array<{ id: string; name: string }> }>(
      await client.callTool({
        name: 'manage_view',
        arguments: { diagramId: 'views-doc', action: 'remove', viewId: 'main-copy' }
      })
    );
    expect(afterRemove.views).toEqual([{ id: 'main', name: 'Main' }]);

    // Removing the last remaining view must fail
    const removeLast = await client.callTool({
      name: 'manage_view',
      arguments: { diagramId: 'views-doc', action: 'remove', viewId: 'main' }
    });
    expect(removeLast.isError).toBe(true);
  });

  it('creates textboxes, validates custom SVG icons against XSS, and applies batch_commands atomically', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'batch-doc', title: 'Batch Doc' }
    });

    // upsert_textbox
    const tbRes = parseToolJson<{ revision: number; textBoxId: string }>(
      await client.callTool({
        name: 'upsert_textbox',
        arguments: {
          diagramId: 'batch-doc',
          id: 'note-1',
          tile: { x: 1, y: 1 },
          content: 'Ingress Tier',
          fontSize: 18,
          orientation: 'Y'
        }
      })
    );
    expect(tbRes).toMatchObject({ revision: 2, textBoxId: 'note-1' });

    // upsert_custom_icon (valid)
    const iconRes = parseToolJson<{
      revision: number;
      iconId: string;
      name: string;
      isIsometric: boolean;
    }>(
      await client.callTool({
        name: 'upsert_custom_icon',
        arguments: {
          diagramId: 'batch-doc',
          id: 'custom-gateway',
          name: 'Custom Gateway',
          svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>'
        }
      })
    );
    expect(iconRes).toMatchObject({
      revision: 3,
      iconId: 'custom-gateway',
      name: 'Custom Gateway',
      isIsometric: false
    });

    // upsert_custom_icon rejects XSS constructs and non-SVG input
    for (const badSvg of [
      'not-an-svg',
      '<svg><script>alert(1)</script></svg>',
      '<svg><foreignObject><div>xss</div></foreignObject></svg>',
      '<svg><iframe src="https://evil.test"></iframe></svg>',
      '<svg><a href="javascript:alert(1)">click</a></svg>',
      '<svg onload="alert(1)"><rect width="10" height="10"/></svg>'
    ]) {
      const rejected = await client.callTool({
        name: 'upsert_custom_icon',
        arguments: {
          diagramId: 'batch-doc',
          id: 'bad-icon',
          name: 'Bad Icon',
          svg: badSvg
        }
      });
      expect(rejected.isError).toBe(true);
    }

    // batch_commands executes atomically in 1 revision bump
    const batchRes = parseToolJson<{
      revision: number;
      appliedCount: number;
      summary: {
        title: string;
        nodeCount: number;
        zoneCount: number;
        connectorCount: number;
        textBoxCount: number;
      };
    }>(
      await client.callTool({
        name: 'batch_commands',
        arguments: {
          diagramId: 'batch-doc',
          commands: [
            { type: 'setTitle', title: 'Batched Architecture' },
            {
              type: 'upsertZone',
              id: 'core-zone',
              from: { x: 0, y: 0 },
              to: { x: 8, y: 6 },
              label: 'Core Zone',
              color: 'blue'
            },
            {
              type: 'upsertNode',
              id: 'gw',
              name: 'Gateway',
              icon: 'custom-gateway',
              tile: { x: 2, y: 2 }
            },
            {
              type: 'upsertNode',
              id: 'db',
              name: 'Database',
              icon: 'core:database',
              tile: { x: 5, y: 2 }
            },
            {
              type: 'connectNodes',
              id: 'gw-db',
              sourceItemId: 'gw',
              targetItemId: 'db',
              description: 'SQL'
            },
            {
              type: 'moveNodes',
              moves: [{ id: 'db', tile: { x: 6, y: 2 } }]
            },
            {
              type: 'upsertTextBox',
              id: 'note-2',
              tile: { x: 3, y: 5 },
              content: 'Primary flow'
            }
          ]
        }
      })
    );
    expect(batchRes.revision).toBe(4);
    expect(batchRes.appliedCount).toBe(7);
    expect(batchRes.summary).toMatchObject({
      title: 'Batched Architecture',
      nodeCount: 2,
      zoneCount: 1,
      connectorCount: 1,
      textBoxCount: 2
    });

    // Failed batch leaves diagram at revision 4
    const failedBatch = await client.callTool({
      name: 'batch_commands',
      arguments: {
        diagramId: 'batch-doc',
        commands: [
          { type: 'setTitle', title: 'Should Not Persist' },
          {
            type: 'upsertNode',
            id: 'colliding',
            name: 'Colliding Node',
            tile: { x: 2, y: 2 }
          }
        ]
      }
    });
    expect(failedBatch.isError).toBe(true);

    const afterFail = parseToolJson<{ revision: number; document: { title: string } }>(
      await client.callTool({ name: 'get_diagram', arguments: { id: 'batch-doc' } })
    );
    expect(afterFail.revision).toBe(4);
    expect(afterFail.document.title).toBe('Batched Architecture');
  });

  it('searches locally installed icon packs with SVG urls stripped and exposes MCP prompts', async () => {
    const packsDir = path.join(tempDir, 'packs');
    await fs.mkdir(packsDir, { recursive: true });
    await fs.writeFile(
      path.join(packsDir, 'cloud-native-isometric.json'),
      JSON.stringify({
        id: 'cloud-native-isometric',
        name: 'Cloud Native Isometric',
        license: 'CC BY-ND 4.0',
        attribution: 'CNCF Contributors',
        icons: [
          {
            id: 'cloud-native-isometric:pod',
            name: 'Kubernetes Pod',
            category: 'cloud-native',
            keywords: ['k8s', 'kubernetes', 'workload'],
            url: 'data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            isIsometric: true
          },
          {
            id: 'cloud-native-isometric:postgres',
            name: 'Postgres Operator',
            category: 'database',
            keywords: ['sql', 'postgres'],
            url: 'data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg"></svg>',
            isIsometric: true
          }
        ]
      }),
      'utf8'
    );

    const packSearch = parseToolJson<{
      icons: Array<{
        id: string;
        packId?: string;
        license?: string;
        url?: string;
      }>;
      count: number;
    }>(
      await client.callTool({
        name: 'search_icons',
        arguments: { query: 'kubernetes', category: 'cloud-native' }
      })
    );
    expect(packSearch.count).toBe(1);
    expect(packSearch.icons[0]).toMatchObject({
      id: 'cloud-native-isometric:pod',
      packId: 'cloud-native-isometric',
      license: 'CC BY-ND 4.0'
    });
    expect(packSearch.icons[0]).not.toHaveProperty('url');

    // includeInstalledPacks: false returns only core icons
    const coreOnly = parseToolJson<{ icons: Array<{ id: string }>; count: number }>(
      await client.callTool({
        name: 'search_icons',
        arguments: { query: 'kubernetes', includeInstalledPacks: false }
      })
    );
    expect(coreOnly.icons.every((icon) => icon.id.startsWith('core:'))).toBe(true);

    // icons://catalog includes installedPacks without raw urls
    const catalogRes = await client.readResource({ uri: 'icons://catalog' });
    const catalogText = (catalogRes.contents[0] as { text?: string } | undefined)?.text ?? '{}';
    const catalog = JSON.parse(catalogText) as {
      coreIcons: Array<{ id: string }>;
      installedPacks: Array<{
        id: string;
        iconCount: number;
        icons: Array<{ id: string; url?: string }>;
      }>;
    };
    expect(catalog.installedPacks).toHaveLength(1);
    expect(catalog.installedPacks[0]?.id).toBe('cloud-native-isometric');
    expect(catalog.installedPacks[0]?.iconCount).toBe(2);
    expect(catalog.installedPacks[0]?.icons[0]).not.toHaveProperty('url');

    // Prompts
    const designPrompt = await client.getPrompt({
      name: 'design_architecture',
      arguments: {
        systemDescription: 'Multi-region event-driven payments API',
        style: 'layered'
      }
    });
    expect(designPrompt.messages).toHaveLength(1);
    const designText = (designPrompt.messages[0]?.content as { text?: string } | undefined)?.text;
    expect(designText).toContain('Multi-region event-driven payments API');
    expect(designText).toContain('batch_commands');
    expect(designText).toContain('layered');

    const reviewPrompt = await client.getPrompt({
      name: 'review_diagram',
      arguments: { diagramId: 'prod-arch' }
    });
    expect(reviewPrompt.messages).toHaveLength(1);
    const reviewText = (reviewPrompt.messages[0]?.content as { text?: string } | undefined)?.text;
    expect(reviewText).toContain('diagram://prod-arch');
    expect(reviewText).toContain('validate_diagram');
  });

  it('imports Compose and Podman Quadlet manifests deterministically via import_infrastructure tool', async () => {
    const composeResult = parseToolJson<{
      id: string;
      format: string;
      importSummary: { nodes: number; zones: number; connectors: number };
      validationIssues: Array<{ severity: string }>;
    }>(
      await client.callTool({
        name: 'import_infrastructure',
        arguments: {
          title: 'MCP Compose Stack',
          content: `
services:
  web:
    image: nginx:alpine
    depends_on: [api]
  api:
    image: node:22
    depends_on: [db]
  db:
    image: postgres:16
`
        }
      })
    );

    expect(composeResult.format).toBe('compose');
    expect(composeResult.importSummary.nodes).toBe(3);
    expect(composeResult.importSummary.connectors).toBe(2);
    expect(composeResult.validationIssues.filter((i) => i.severity === 'error')).toHaveLength(0);

    // Updating an existing diagram via multi-file Quadlet input replaces its active view cleanly.
    const quadletResult = parseToolJson<{
      id: string;
      format: string;
      importSummary: { nodes: number; zones: number; connectors: number };
    }>(
      await client.callTool({
        name: 'import_infrastructure',
        arguments: {
          diagramId: composeResult.id,
          files: {
            'app.pod': '[Pod]\nPodName=app\n',
            'api.container':
              '[Unit]\nAfter=db.container\n[Container]\nImage=node:22\nPod=app.pod\n',
            'db.container': '[Container]\nImage=postgres:16\nPod=app.pod\n'
          }
        }
      })
    );

    expect(quadletResult.id).toBe(composeResult.id);
    expect(quadletResult.format).toBe('quadlet');
    expect(quadletResult.importSummary.nodes).toBe(2);
    expect(quadletResult.importSummary.zones).toBe(1);
    expect(quadletResult.importSummary.connectors).toBe(1);

    // Multi-namespace Kubernetes / helm template YAML with secret redaction
    const k8sResult = parseToolJson<{
      id: string;
      format: string;
      importSummary: { nodes: number; zones: number; connectors: number };
      validationIssues: Array<{ severity: string }>;
    }>(
      await client.callTool({
        name: 'import_infrastructure',
        arguments: {
          includeConfigResources: true,
          content: `
apiVersion: v1
kind: Namespace
metadata:
  name: web
---
apiVersion: v1
kind: Namespace
metadata:
  name: data
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: main-ingress
  namespace: web
spec:
  rules:
    - http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web-svc
                port:
                  number: 80
---
apiVersion: v1
kind: Service
metadata:
  name: web-svc
  namespace: web
spec:
  selector:
    app: web
  ports:
    - port: 80
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web-app
  namespace: web
spec:
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:alpine
          envFrom:
            - secretRef:
                name: web-secret
---
apiVersion: v1
kind: Secret
metadata:
  name: web-secret
  namespace: web
stringData:
  API_KEY: "MCP_SECRET_MUST_BE_REDACTED"
---
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: pg-db
  namespace: data
spec:
  template:
    metadata:
      labels:
        app: pg
    spec:
      containers:
        - name: postgres
          image: postgres:16
`
        }
      })
    );

    expect(k8sResult.format).toBe('kubernetes');
    expect(k8sResult.importSummary.zones).toBe(2);
    expect(k8sResult.importSummary.nodes).toBe(5); // Ingress, Service, Deployment, Secret, StatefulSet
    expect(k8sResult.importSummary.connectors).toBe(3); // Ingress->Svc, Svc->Deploy, Deploy->Secret
    expect(k8sResult.validationIssues.filter((i) => i.severity === 'error')).toHaveLength(0);

    const k8sDoc = parseToolJson<{ document: unknown }>(
      await client.callTool({
        name: 'get_diagram',
        arguments: { id: k8sResult.id }
      })
    );
    expect(JSON.stringify(k8sDoc.document)).not.toContain('MCP_SECRET_MUST_BE_REDACTED');
  });

  it('supports hierarchical parentViewId and linkedViewId on views, nodes, and zones (ADR-0013)', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'c4-hierarchy', title: 'C4 Hierarchy' }
    });

    await client.callTool({
      name: 'manage_view',
      arguments: {
        diagramId: 'c4-hierarchy',
        action: 'upsert',
        viewId: 'orders-detail',
        name: 'Orders Detail',
        parentViewId: 'main'
      }
    });

    await client.callTool({
      name: 'upsert_zone',
      arguments: {
        diagramId: 'c4-hierarchy',
        viewId: 'main',
        id: 'backend-zone',
        from: { x: 0, y: 0 },
        to: { x: 3, y: 3 },
        label: 'Backend',
        linkedViewId: 'orders-detail'
      }
    });

    await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'c4-hierarchy',
        viewId: 'main',
        id: 'orders-api',
        name: 'Orders API',
        tile: { x: 1, y: 1 },
        linkedViewId: 'orders-detail'
      }
    });

    const fetched = parseToolJson<{
      document: {
        views: Array<{
          id: string;
          parentViewId?: string;
          items: Array<{ id: string; linkedViewId?: string }>;
          zones: Array<{ id: string; linkedViewId?: string }>;
        }>;
      };
    }>(
      await client.callTool({
        name: 'get_diagram',
        arguments: { id: 'c4-hierarchy' }
      })
    );

    const mainView = fetched.document.views.find((v) => v.id === 'main');
    const childView = fetched.document.views.find((v) => v.id === 'orders-detail');
    expect(childView?.parentViewId).toBe('main');
    expect(mainView?.items.find((i) => i.id === 'orders-api')?.linkedViewId).toBe('orders-detail');
    expect(mainView?.zones.find((z) => z.id === 'backend-zone')?.linkedViewId).toBe(
      'orders-detail'
    );

    const validation = parseToolJson<{ valid: boolean; errorCount: number }>(
      await client.callTool({
        name: 'validate_diagram',
        arguments: { diagramId: 'c4-hierarchy' }
      })
    );
    expect(validation.valid).toBe(true);
    expect(validation.errorCount).toBe(0);
  });

  it('supports network zones, node IP/subtitle/overlays, connector category/speed, and manage_overlay (ADR-0015)', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { id: 'homelab-net', title: 'Homelab Network' }
    });

    // Upsert overlay networks via manage_overlay
    const createdOverlay = parseToolJson<{
      overlays: Array<{ id: string; name: string; color?: string; cidr?: string }>;
    }>(
      await client.callTool({
        name: 'manage_overlay',
        arguments: {
          diagramId: 'homelab-net',
          action: 'upsert',
          id: 'tailscale',
          name: 'Tailscale',
          color: '#6366f1',
          cidr: '100.64.0.0/10'
        }
      })
    );
    expect(createdOverlay.overlays).toEqual([
      { id: 'tailscale', name: 'Tailscale', color: '#6366f1', cidr: '100.64.0.0/10' }
    ]);

    // Missing name on upsert fails loudly
    const invalidOverlay = await client.callTool({
      name: 'manage_overlay',
      arguments: {
        diagramId: 'homelab-net',
        action: 'upsert',
        id: 'wireguard'
      }
    });
    expect(invalidOverlay.isError).toBe(true);

    // Zone with network metadata
    await client.callTool({
      name: 'upsert_zone',
      arguments: {
        diagramId: 'homelab-net',
        id: 'vlan-servers',
        from: { x: 0, y: 0 },
        to: { x: 6, y: 4 },
        color: 'blue',
        label: 'Servers',
        network: {
          vlanId: 20,
          cidr: '10.10.20.0/24',
          gateway: '10.10.20.1',
          note: 'No outbound SMTP'
        }
      }
    });

    // Nodes with ip, subtitle, and overlays
    await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'homelab-net',
        id: 'router',
        name: 'Core Router',
        icon: 'core:gateway',
        tile: { x: 1, y: 2 },
        ip: '10.10.20.1',
        subtitle: 'OPNsense',
        overlays: ['tailscale']
      }
    });

    await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'homelab-net',
        id: 'nas',
        name: 'Storage NAS',
        icon: 'core:storage',
        tile: { x: 4, y: 2 },
        ip: '10.10.20.20',
        subtitle: 'TrueNAS',
        overlays: ['tailscale']
      }
    });

    // Connector with category and speed
    await client.callTool({
      name: 'connect_nodes',
      arguments: {
        diagramId: 'homelab-net',
        id: 'link-uplink',
        sourceItemId: 'router',
        targetItemId: 'nas',
        category: 'storage',
        speed: '10G SFP+',
        description: 'NFS / iSCSI'
      }
    });

    const validation = parseToolJson<{ valid: boolean; errorCount: number; warningCount: number }>(
      await client.callTool({
        name: 'validate_diagram',
        arguments: { diagramId: 'homelab-net' }
      })
    );
    expect(validation).toMatchObject({ valid: true, errorCount: 0, warningCount: 0 });

    // Verify stored fields
    const afterSet = parseToolJson<{
      document: {
        overlays: Array<{ id: string }>;
        items: Array<{ id: string; ip?: string; subtitle?: string; overlays?: string[] }>;
        views: Array<{
          zones: Array<{
            id: string;
            network?: { vlanId?: number; cidr?: string; gateway?: string; note?: string };
          }>;
          connectors: Array<{ id: string; category?: string; speed?: string }>;
        }>;
      };
    }>(await client.callTool({ name: 'get_diagram', arguments: { id: 'homelab-net' } }));

    expect(afterSet.document.views[0]?.zones[0]?.network).toEqual({
      vlanId: 20,
      cidr: '10.10.20.0/24',
      gateway: '10.10.20.1',
      note: 'No outbound SMTP'
    });
    expect(afterSet.document.items.find((i) => i.id === 'nas')).toMatchObject({
      ip: '10.10.20.20',
      subtitle: 'TrueNAS',
      overlays: ['tailscale']
    });
    expect(afterSet.document.views[0]?.connectors[0]).toMatchObject({
      id: 'link-uplink',
      category: 'storage',
      speed: '10G SFP+'
    });

    // Clear zone network metadata with null, clear connector category/speed with null,
    // and clear node ip/subtitle with null
    await client.callTool({
      name: 'upsert_zone',
      arguments: {
        diagramId: 'homelab-net',
        id: 'vlan-servers',
        from: { x: 0, y: 0 },
        to: { x: 6, y: 4 },
        network: null
      }
    });
    await client.callTool({
      name: 'upsert_node',
      arguments: {
        diagramId: 'homelab-net',
        id: 'router',
        name: 'Core Router',
        ip: null,
        subtitle: null
      }
    });
    await client.callTool({
      name: 'connect_nodes',
      arguments: {
        diagramId: 'homelab-net',
        id: 'link-uplink',
        sourceItemId: 'router',
        targetItemId: 'nas',
        category: null,
        speed: null
      }
    });

    // Remove overlay and confirm node reference cleanup
    const afterOverlayRemove = parseToolJson<{ overlays: Array<{ id: string }> }>(
      await client.callTool({
        name: 'manage_overlay',
        arguments: {
          diagramId: 'homelab-net',
          action: 'remove',
          id: 'tailscale'
        }
      })
    );
    expect(afterOverlayRemove.overlays).toEqual([]);

    const afterClear = parseToolJson<{
      document: {
        items: Array<{ id: string; ip?: string; subtitle?: string; overlays?: string[] }>;
        views: Array<{
          zones: Array<{ id: string; network?: unknown }>;
          connectors: Array<{ id: string; category?: string; speed?: string }>;
        }>;
      };
    }>(await client.callTool({ name: 'get_diagram', arguments: { id: 'homelab-net' } }));

    expect(afterClear.document.views[0]?.zones[0]?.network).toBeUndefined();
    const routerAfter = afterClear.document.items.find((i) => i.id === 'router');
    expect(routerAfter?.ip).toBeUndefined();
    expect(routerAfter?.subtitle).toBeUndefined();
    expect(routerAfter?.overlays).toBeUndefined();
    const nasAfter = afterClear.document.items.find((i) => i.id === 'nas');
    expect(nasAfter?.overlays).toBeUndefined();
    const connAfter = afterClear.document.views[0]?.connectors[0];
    expect(connAfter?.category).toBeUndefined();
    expect(connAfter?.speed).toBeUndefined();

    // batch_commands supports overlay + network zone + renumberZoneSubnet atomically
    await client.callTool({
      name: 'batch_commands',
      arguments: {
        diagramId: 'homelab-net',
        commands: [
          {
            type: 'upsertOverlay',
            overlay: { id: 'wg-mesh', name: 'WireGuard', color: '#10b981' }
          },
          {
            type: 'upsertZone',
            id: 'vlan-servers',
            from: { x: 0, y: 0 },
            to: { x: 6, y: 4 },
            network: { cidr: '10.10.20.0/24', vlanId: 20, gateway: '10.10.20.1' }
          },
          {
            type: 'renumberZoneSubnet',
            zoneId: 'vlan-servers',
            newCidr: '10.20.30.0/24'
          },
          {
            type: 'upsertNode',
            id: 'nas',
            name: 'Storage NAS',
            tile: { x: 4, y: 2 },
            overlays: ['wg-mesh']
          },
          {
            type: 'connectNodes',
            id: 'link-uplink',
            sourceItemId: 'router',
            targetItemId: 'nas',
            category: 'tunnel',
            speed: '2.5G'
          }
        ]
      }
    });

    const afterBatch = parseToolJson<{
      document: {
        overlays: Array<{ id: string }>;
        items: Array<{ id: string; ip?: string; overlays?: string[] }>;
        views: Array<{
          zones: Array<{ network?: { cidr?: string; gateway?: string } }>;
          connectors: Array<{ category?: string; speed?: string }>;
        }>;
      };
    }>(await client.callTool({ name: 'get_diagram', arguments: { id: 'homelab-net' } }));

    expect(afterBatch.document.overlays.map((o) => o.id)).toEqual(['wg-mesh']);
    expect(afterBatch.document.views[0]?.zones[0]?.network).toEqual({
      cidr: '10.20.30.0/24',
      vlanId: 20,
      gateway: '10.20.30.1'
    });
    expect(afterBatch.document.items.find((i) => i.id === 'nas')).toMatchObject({
      ip: '10.20.30.20',
      overlays: ['wg-mesh']
    });
    expect(afterBatch.document.views[0]?.connectors[0]).toMatchObject({
      category: 'tunnel',
      speed: '2.5G'
    });
  });

  it('standardizes diagramId across tools, exposes built-in colors in icons://catalog, and supports semantic placement & parity in batch_commands', async () => {
    const catalogRes = await client.readResource({ uri: 'icons://catalog' });
    const catalogJson = JSON.parse(
      catalogRes.contents[0] && 'text' in catalogRes.contents[0]
        ? catalogRes.contents[0].text
        : '{}'
    ) as { colors?: Array<{ id: string; value: string }> };
    expect(catalogJson.colors?.map((c) => c.id)).toEqual([
      'blue',
      'indigo',
      'emerald',
      'amber',
      'rose',
      'slate'
    ]);

    // create_diagram & get_diagram accept diagramId
    const created = parseToolJson<{ id: string; revision: number }>(
      await client.callTool({
        name: 'create_diagram',
        arguments: { diagramId: 'ergonomics-doc', title: 'Ergonomics Test' }
      })
    );
    expect(created.id).toBe('ergonomics-doc');

    // batch_commands supports zoneId, relativeTo, linkedViewId, animated, and parentViewId
    const batch = parseToolJson<{ id: string; appliedCount: number }>(
      await client.callTool({
        name: 'batch_commands',
        arguments: {
          diagramId: 'ergonomics-doc',
          commands: [
            {
              type: 'upsertView',
              id: 'detail',
              name: 'Detail View',
              parentViewId: 'main'
            },
            {
              type: 'upsertZone',
              id: 'app-zone',
              from: { x: 0, y: 0 },
              to: { x: 6, y: 6 },
              color: 'indigo',
              label: 'App Tier',
              linkedViewId: 'detail'
            },
            {
              type: 'upsertNode',
              id: 'api',
              name: 'API',
              icon: 'core:gateway',
              zoneId: 'app-zone',
              linkedViewId: 'detail'
            },
            {
              type: 'upsertNode',
              id: 'db',
              name: 'DB',
              icon: 'core:database',
              relativeTo: { nodeId: 'api', direction: 'east', gap: 2 }
            },
            {
              type: 'connectNodes',
              id: 'c-api-db',
              sourceItemId: 'api',
              targetItemId: 'db',
              color: 'emerald',
              animated: true
            }
          ]
        }
      })
    );
    expect(batch.appliedCount).toBe(5);

    const fetched = parseToolJson<{
      id: string;
      document: {
        views: Array<{
          id: string;
          parentViewId?: string;
          zones: Array<{ id: string; linkedViewId?: string }>;
          items: Array<{ id: string; tile: { x: number; y: number }; linkedViewId?: string }>;
          connectors: Array<{ id: string; animated?: boolean }>;
        }>;
      };
    }>(await client.callTool({ name: 'get_diagram', arguments: { diagramId: 'ergonomics-doc' } }));

    expect(fetched.id).toBe('ergonomics-doc');
    const mainView = fetched.document.views.find((v) => v.id === 'main');
    const detailView = fetched.document.views.find((v) => v.id === 'detail');
    expect(detailView?.parentViewId).toBe('main');
    expect(mainView?.zones[0]?.linkedViewId).toBe('detail');
    const apiNode = mainView?.items.find((n) => n.id === 'api');
    const dbNode = mainView?.items.find((n) => n.id === 'db');
    expect(apiNode?.linkedViewId).toBe('detail');
    expect(dbNode?.tile.x).toBeGreaterThan(apiNode?.tile.x ?? -1);
    expect(mainView?.connectors[0]?.animated).toBe(true);

    // delete_diagram accepts diagramId
    const deleted = parseToolJson<{ id: string; deleted: boolean }>(
      await client.callTool({
        name: 'delete_diagram',
        arguments: { diagramId: 'ergonomics-doc' }
      })
    );
    expect(deleted).toEqual({ id: 'ergonomics-doc', deleted: true });
  });

  it('returns an actionable error from export_png when optional sharp is unavailable, and returns an MCP image block when a renderer is configured', async () => {
    await client.callTool({
      name: 'create_diagram',
      arguments: { diagramId: 'png-doc', title: 'PNG Test' }
    });

    // Verify missing-renderer error surfaces cleanly as an MCP error regardless of whether sharp is installed locally
    const missingServer = createDraftcubeMcpServer({
      backend,
      renderSvgToPng: async () => {
        throw new Error(
          'PNG export requires the optional "sharp" dependency. Install it with "npm install --no-save sharp" (or build Docker with "--build-arg ENABLE_PNG_EXPORT=true"), or use "export_svg" instead.'
        );
      }
    });
    const missingClient = new Client({ name: 'test-missing-png-client', version: '0.1.0' });
    const [missingClientTransport, missingServerTransport] = InMemoryTransport.createLinkedPair();
    await missingServer.connect(missingServerTransport);
    await missingClient.connect(missingClientTransport);

    try {
      const missingSharpRes = await missingClient.callTool({
        name: 'export_png',
        arguments: { diagramId: 'png-doc' }
      });
      expect(missingSharpRes.isError).toBe(true);
      const missingText =
        Array.isArray(missingSharpRes.content) &&
        missingSharpRes.content[0] &&
        'text' in missingSharpRes.content[0]
          ? missingSharpRes.content[0].text
          : '';
      expect(missingText).toContain('sharp');
      expect(missingText).toContain('export_svg');
    } finally {
      await missingClient.close();
      await missingServer.close();
    }

    // With an injected PNG renderer, export_png returns an MCP image content block + metadata
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const renderSpy = vi.fn(async (svg: string, opts: { scale: number; maxDimension: number }) => {
      expect(svg).toContain('<svg');
      expect(opts).toEqual({ scale: 2, maxDimension: 1024 });
      return { data: fakePng, width: 800, height: 600 };
    });

    const pngServer = createDraftcubeMcpServer({
      backend,
      renderSvgToPng: renderSpy
    });
    const pngClient = new Client({ name: 'test-png-client', version: '0.1.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await pngServer.connect(serverTransport);
    await pngClient.connect(clientTransport);

    try {
      const pngRes = await pngClient.callTool({
        name: 'export_png',
        arguments: { diagramId: 'png-doc', scale: 2, maxDimension: 1024, theme: 'dark' }
      });
      expect(pngRes.isError).toBeFalsy();
      expect(renderSpy).toHaveBeenCalledTimes(1);
      const blocks = Array.isArray(pngRes.content) ? pngRes.content : [];
      expect(blocks[0]).toEqual({
        type: 'image',
        mimeType: 'image/png',
        data: fakePng.toString('base64')
      });
      const metaText = blocks[1] && 'text' in blocks[1] ? blocks[1].text : '{}';
      expect(JSON.parse(metaText)).toEqual({
        id: 'png-doc',
        width: 800,
        height: 600,
        bytes: fakePng.byteLength
      });
    } finally {
      await pngClient.close();
      await pngServer.close();
    }
  });
});
