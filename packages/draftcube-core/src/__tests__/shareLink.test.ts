import { describe, expect, it } from 'vitest';
import { applyCommands } from '../commands.js';
import { createEmptyDiagram } from '../schema/diagram.js';
import {
  decodeDiagramSnapshot,
  encodeDiagramSnapshot,
  extractSharePayloadFromHash,
  MAX_DECOMPRESSED_BYTES,
  MAX_ENCODED_CHARS,
  SHARE_HASH_PREFIX
} from '../shareLink.js';

const compressRawBytes = async (bytes: Uint8Array): Promise<string> => {
  const stream = new CompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  const writePromise = writer.write(bytes as Uint8Array<ArrayBuffer>).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return Buffer.from(out).toString('base64url');
};

describe('shareLink (ADR-0010)', () => {
  it('round-trips a complex diagram with zones, animated connectors, network metadata, and referenced custom icons', async () => {
    const base = createEmptyDiagram('Shared Platform', 'shared-platform');
    const { document } = applyCommands(base, [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:used',
          name: 'Used Icon',
          url: 'data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E',
          isIsometric: true,
          collection: 'custom'
        }
      },
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:unused',
          name: 'Unused Icon',
          url: 'data:image/png;base64,AAAA',
          isIsometric: false,
          collection: 'custom'
        }
      },
      {
        type: 'upsertZone',
        id: 'vlan-10',
        from: { x: 0, y: 0 },
        to: { x: 6, y: 4 },
        color: 'indigo',
        label: 'App Tier',
        network: { cidr: '10.0.10.0/24', vlanId: 10, gateway: '10.0.10.1' }
      },
      {
        type: 'upsertNode',
        id: 'gw',
        name: 'API Gateway',
        icon: 'custom:used',
        ip: '10.0.10.5',
        description: '**Edge** ingress',
        tile: { x: 1, y: 2 }
      },
      {
        type: 'upsertNode',
        id: 'db',
        name: 'Primary DB',
        icon: 'core:database',
        tile: { x: 4, y: 2 }
      },
      {
        type: 'connectNodes',
        id: 'c-gw-db',
        sourceItemId: 'gw',
        targetItemId: 'db',
        color: 'emerald',
        animated: true,
        description: 'SQL'
      }
    ]);

    const encoded = await encodeDiagramSnapshot(document);
    expect(encoded.fragment.startsWith(`${SHARE_HASH_PREFIX}v1.`)).toBe(true);
    expect(encoded.prunedCustomIconCount).toBe(1);
    expect(encoded.strippedCustomIconCount).toBe(0);
    expect(extractSharePayloadFromHash(encoded.fragment)).toBe(encoded.payload);

    const decoded = await decodeDiagramSnapshot(encoded.fragment);
    expect(decoded.title).toBe('Shared Platform');
    expect(decoded.customIcons.map((i) => i.id)).toEqual(['custom:used']);
    expect(decoded.views[0]?.zones[0]?.network?.cidr).toBe('10.0.10.0/24');
    expect(decoded.views[0]?.connectors[0]?.animated).toBe(true);
  });

  it('strips custom icons and remaps affected items to core:server when stripCustomIcons is true', async () => {
    const base = createEmptyDiagram('Custom Heavy');
    const { document } = applyCommands(base, [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:logo',
          name: 'Logo',
          url: 'data:image/png;base64,AAAA',
          isIsometric: false,
          collection: 'custom'
        }
      },
      {
        type: 'upsertNode',
        id: 'svc',
        name: 'Service',
        icon: 'custom:logo',
        tile: { x: 2, y: 2 }
      }
    ]);

    const encoded = await encodeDiagramSnapshot(document, { stripCustomIcons: true });
    expect(encoded.strippedCustomIconCount).toBe(1);

    const decoded = await decodeDiagramSnapshot(encoded.payload);
    expect(decoded.customIcons).toEqual([]);
    expect(decoded.items.find((i) => i.id === 'svc')?.icon).toBe('core:server');
  });

  it('rejects unsupported versions, malformed base64url, oversized encoded strings, and invalid schemas', async () => {
    await expect(decodeDiagramSnapshot('')).rejects.toThrow(/empty/i);
    await expect(decodeDiagramSnapshot('v2.abc123')).rejects.toThrow(/Unsupported.*v2/i);
    await expect(decodeDiagramSnapshot('v1.bad+chars/here=')).rejects.toThrow(/base64url/i);
    await expect(decodeDiagramSnapshot(`v1.${'a'.repeat(MAX_ENCODED_CHARS + 10)}`)).rejects.toThrow(
      /maximum/i
    );

    const invalidSchemaPayload = `v1.${await compressRawBytes(
      new TextEncoder().encode(JSON.stringify({ title: '' }))
    )}`;
    await expect(decodeDiagramSnapshot(invalidSchemaPayload)).rejects.toThrow(/schema/i);
  });

  it('aborts decompression bombs exceeding MAX_DECOMPRESSED_BYTES', async () => {
    // Highly compressible 300 KiB payload compresses to < 1 KiB but expands past 256 KiB.
    const bombBytes = new TextEncoder().encode('A'.repeat(MAX_DECOMPRESSED_BYTES + 40_000));
    const bombPayload = `v1.${await compressRawBytes(bombBytes)}`;
    expect(bombPayload.length).toBeLessThan(2048);

    await expect(decodeDiagramSnapshot(bombPayload)).rejects.toThrow(/maximum decompressed size/i);
  });
});
