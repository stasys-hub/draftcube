import { STARTER_TEMPLATES } from '@draftcube/core';
import { FolderPlus, LayoutTemplate, Save, Trash2 } from 'lucide-react';
import type React from 'react';
import { useState } from 'react';
import { Badge, Button, Input, SectionLabel, Separator } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

const formatUpdatedAt = (iso: string): string => {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso;
  }
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
};

export interface DiagramsPanelProps {
  /** Optional callback invoked after switching diagrams or applying a template to close host modal. */
  onComplete?: () => void;
}

/**
 * Diagrams management panel for creating, saving, switching, deleting diagrams,
 * and launching starter architecture templates.
 */
export const DiagramsPanel = ({ onComplete }: DiagramsPanelProps = {}) => {
  const diagramId = useEditorStore((s) => s.diagramId);
  const savedDiagrams = useEditorStore((s) => s.savedDiagrams);
  const createNewDiagram = useEditorStore((s) => s.createNewDiagram);
  const applyTemplateToActiveView = useEditorStore((s) => s.applyTemplateToActiveView);
  const createFromTemplate = useEditorStore((s) => s.createFromTemplate);
  const openDiagram = useEditorStore((s) => s.openDiagram);
  const saveCurrentDiagram = useEditorStore((s) => s.saveCurrentDiagram);
  const deleteDiagramById = useEditorStore((s) => s.deleteDiagramById);

  const [newTitle, setNewTitle] = useState('');
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);

  const handleCreate = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newTitle.trim();
    void createNewDiagram(trimmed.length > 0 ? trimmed : undefined);
    setNewTitle('');
    onComplete?.();
  };

  const handleApplyTemplateToView = (templateId: string) => {
    try {
      applyTemplateToActiveView(templateId);
      onComplete?.();
    } catch {
      // Store surfaces errors via lastError.
    }
  };

  const handleCreateFromTemplate = async (templateId: string) => {
    if (creatingTemplateId !== null) return;
    setCreatingTemplateId(templateId);
    try {
      await createFromTemplate(templateId);
      onComplete?.();
    } catch {
      // Store surfaces any persistence error via lastError.
    } finally {
      setCreatingTemplateId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={handleCreate} className="flex items-center gap-1.5">
        <Input
          value={newTitle}
          onChange={(event) => setNewTitle(event.target.value)}
          placeholder="New diagram title..."
          aria-label="New diagram title"
        />
        <Button type="submit" variant="default" size="sm" className="shrink-0">
          <FolderPlus className="h-3.5 w-3.5" />
          New
        </Button>
      </form>

      <Button
        variant="secondary"
        size="sm"
        className="w-full justify-center"
        onClick={() => void saveCurrentDiagram()}
      >
        <Save className="h-3.5 w-3.5" />
        Save Current Diagram
      </Button>

      <Separator />

      <div className="flex items-center justify-between">
        <SectionLabel>Saved Diagrams</SectionLabel>
        <span className="text-[11px] font-medium text-[var(--text-muted)]">
          {savedDiagrams.length}
        </span>
      </div>

      {savedDiagrams.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-4 text-center text-xs text-[var(--text-muted)]">
          No saved diagrams yet. Save the current workspace or create a new diagram above.
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {savedDiagrams.map((item) => {
            const isActive = item.id === diagramId;
            return (
              <li
                key={item.id}
                className={cn(
                  'group flex items-center gap-1.5 rounded-xl border p-2 transition-colors',
                  isActive
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]'
                )}
              >
                <button
                  type="button"
                  onClick={() => {
                    void openDiagram(item.id);
                    onComplete?.();
                  }}
                  className="min-w-0 flex-1 text-left focus:outline-none cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                      {item.title}
                    </span>
                    <Badge
                      variant={item.source === 'server' ? 'success' : 'neutral'}
                      className="shrink-0 text-[10px]"
                    >
                      {item.source === 'server' ? 'Server' : 'Local'}
                    </Badge>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
                    <span>rev #{item.revision}</span>
                    <span>•</span>
                    <span className="truncate">{formatUpdatedAt(item.updatedAt)}</span>
                  </div>
                </button>
                <button
                  type="button"
                  aria-label={`Delete ${item.title}`}
                  onClick={() => void deleteDiagramById(item.id)}
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                    'text-[var(--text-muted)] transition-colors hover:bg-rose-500/15 hover:text-rose-400',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer'
                  )}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <Separator />

      <div className="flex items-center justify-between">
        <SectionLabel className="inline-flex items-center gap-1.5">
          <LayoutTemplate className="h-3.5 w-3.5 text-[var(--accent)]" />
          Starter Templates
        </SectionLabel>
        <span className="text-[11px] font-medium text-[var(--text-muted)]">
          {STARTER_TEMPLATES.length}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {STARTER_TEMPLATES.map((template) => {
          const isCreating = creatingTemplateId === template.id;
          return (
            <div
              key={template.id}
              className={cn(
                'group flex items-start gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5',
                'transition-colors hover:border-[var(--accent)]/50 hover:bg-[var(--surface-hover)]'
              )}
            >
              <button
                type="button"
                disabled={creatingTemplateId !== null}
                onClick={() => handleApplyTemplateToView(template.id)}
                className={cn(
                  'flex min-w-0 flex-1 flex-col gap-1.5 rounded-lg text-left',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                  'disabled:pointer-events-none disabled:opacity-60 cursor-pointer'
                )}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {template.name}
                  </span>
                  <Badge variant="neutral" className="shrink-0 text-[10px]">
                    {template.category}
                  </Badge>
                </div>
                <p className="line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {template.description}
                </p>
                <div className="flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                  <span>
                    {template.nodeCount} nodes · {template.zoneCount} zones
                  </span>
                  <span className="font-medium text-[var(--accent)]">
                    {isCreating ? 'Creating...' : 'Fills current view'}
                  </span>
                </div>
              </button>
              <button
                type="button"
                disabled={creatingTemplateId !== null}
                aria-label={`New diagram from ${template.name}`}
                title="Create as a new diagram"
                onClick={() => void handleCreateFromTemplate(template.id)}
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                  'text-[var(--text-muted)] transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                  'disabled:pointer-events-none disabled:opacity-60 cursor-pointer'
                )}
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
