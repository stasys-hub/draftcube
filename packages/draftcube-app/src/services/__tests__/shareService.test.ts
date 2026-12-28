import { applyCommands, createEmptyDiagram, encodeDiagramSnapshot } from '@draftcube/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useEditorStore } from '@/store/editorStore';
import { decodeSharedSnapshotFromHash, sanitizeSharedDiagram } from '../shareService';

describe('shareService & workspace isolation (ADR-0010)', () => {
  const initialSnapshot = useEditorStore.getState();

  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    useEditorStore.setState({
      ...initialSnapshot,
      sharedSnapshotMode: false,
      serverAvailable: false,
      lastError: null
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
    localStorage.clear();
  });

  it('sanitizes XSS inside SVG custom icons and drops unsafe icon URLs', async () => {
    const base = createEmptyDiagram('Untrusted Shared');
    const xssSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10"/></svg>';
    const { document } = applyCommands(base, [
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:xss-svg',
          name: 'XSS SVG',
          url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xssSvg)}`,
          isIsometric: true,
          collection: 'custom'
        }
      },
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:tracking-pixel',
          name: 'Tracker',
          url: 'https://evil.example/pixel.png',
          isIsometric: false,
          collection: 'custom'
        }
      },
      {
        type: 'upsertCustomIcon',
        icon: {
          id: 'custom:js-url',
          name: 'JS URL',
          url: 'javascript:alert(3)',
          isIsometric: false,
          collection: 'custom'
        }
      },
      {
        type: 'upsertNode',
        id: 'n-svg',
        name: 'SVG Node',
        icon: 'custom:xss-svg',
        tile: { x: 1, y: 1 }
      },
      {
        type: 'upsertNode',
        id: 'n-tracker',
        name: 'Tracker Node',
        icon: 'custom:tracking-pixel',
        tile: { x: 3, y: 1 }
      },
      {
        type: 'upsertNode',
        id: 'n-js',
        name: 'JS Node',
        icon: 'custom:js-url',
        tile: { x: 5, y: 1 }
      }
    ]);

    const encoded = await encodeDiagramSnapshot(document);
    const decoded = await decodeSharedSnapshotFromHash(encoded.fragment);
    if (!decoded) {
      throw new Error('Expected decoded snapshot.');
    }

    const sanitized = sanitizeSharedDiagram(decoded);
    expect(sanitized.customIcons.map((i) => i.id)).toEqual(['custom:xss-svg']);
    const cleanedSvgUrl = decodeURIComponent(sanitized.customIcons[0]?.url ?? '');
    expect(cleanedSvgUrl).toContain('<rect');
    expect(cleanedSvgUrl).not.toContain('<script');
    expect(cleanedSvgUrl).not.toContain('onload');

    // Dropped unsafe icons remap cleanly to core:server
    expect(sanitized.items.find((i) => i.id === 'n-tracker')?.icon).toBe('core:server');
    expect(sanitized.items.find((i) => i.id === 'n-js')?.icon).toBe('core:server');
  });

  it('loads a shared snapshot in isolated preview mode without overwriting local workspace diagrams until Save Copy is clicked', async () => {
    const existingLocalDoc = createEmptyDiagram('My Private Diagram', 'my-private');
    localStorage.setItem(
      'draftcube-v2-diagrams',
      JSON.stringify({
        'my-private': {
          id: 'my-private',
          revision: 4,
          updatedAt: '2026-12-20T00:00:00.000Z',
          document: existingLocalDoc
        }
      })
    );
    localStorage.setItem('draftcube-v2-active-diagram', 'my-private');

    const sharedDoc = createEmptyDiagram('Shared RFC Diagram', 'shared-rfc');
    useEditorStore.getState().loadSharedSnapshot(sharedDoc);

    const stateAfterLoad = useEditorStore.getState();
    expect(stateAfterLoad.sharedSnapshotMode).toBe(true);
    expect(stateAfterLoad.document.title).toBe('Shared RFC Diagram');

    // Editing while in shared snapshot mode must NOT clobber localStorage
    vi.useFakeTimers();
    try {
      useEditorStore.getState().executeCommand({ type: 'setTitle', title: 'Edited Preview' });
      vi.advanceTimersByTime(500);
    } finally {
      vi.useRealTimers();
    }

    const storedBeforeSave = JSON.parse(localStorage.getItem('draftcube-v2-diagrams') ?? '{}');
    expect(Object.keys(storedBeforeSave)).toEqual(['my-private']);
    expect(storedBeforeSave['my-private'].document.title).toBe('My Private Diagram');

    // Explicit Save Copy persists under a new ID without touching `my-private`
    await useEditorStore.getState().saveSharedSnapshotCopy();
    const stateAfterSave = useEditorStore.getState();
    expect(stateAfterSave.sharedSnapshotMode).toBe(false);

    const storedAfterSave = JSON.parse(localStorage.getItem('draftcube-v2-diagrams') ?? '{}');
    expect(storedAfterSave['my-private'].document.title).toBe('My Private Diagram');
    expect(Object.keys(storedAfterSave).length).toBe(2);
    expect(storedAfterSave[stateAfterSave.diagramId]?.document.title).toBe('Edited Preview');
  });
});
