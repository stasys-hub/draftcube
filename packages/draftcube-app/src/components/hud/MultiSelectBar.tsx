import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignHorizontalSpaceAround,
  AlignVerticalSpaceAround,
  BringToFront,
  type LucideIcon,
  SendToBack,
  SquareDashed,
  Trash2
} from 'lucide-react';
import {
  Badge,
  FLOATING_SURFACE_CLASS,
  Tooltip,
  TooltipProvider
} from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

interface ActionButtonProps {
  label: string;
  tooltip?: string;
  icon: LucideIcon;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

const ToolbarActionButton = ({
  label,
  tooltip,
  icon: Icon,
  disabled = false,
  danger = false,
  onClick
}: ActionButtonProps) => {
  const button = (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      className={cn(
        'flex h-8 w-8 items-center justify-center rounded-xl transition-colors cursor-pointer',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
        'disabled:pointer-events-none disabled:opacity-35',
        danger
          ? 'text-rose-400 hover:bg-rose-500/15 hover:text-rose-300'
          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]'
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );

  return (
    <Tooltip label={tooltip ?? label} side="top">
      {disabled ? <span className="inline-flex">{button}</span> : button}
    </Tooltip>
  );
};

/**
 * Floating action toolbar centered above the bottom tool dock when 2+ nodes are selected.
 */
export const MultiSelectBar = () => {
  const selectedNodeCount = useEditorStore((s) => s.selection.nodeIds.length);
  const wrapSelectionInZone = useEditorStore((s) => s.wrapSelectionInZone);
  const alignSelectedNodes = useEditorStore((s) => s.alignSelectedNodes);
  const distributeSelectedNodes = useEditorStore((s) => s.distributeSelectedNodes);
  const reorderSelection = useEditorStore((s) => s.reorderSelection);
  const deleteSelection = useEditorStore((s) => s.deleteSelection);

  if (selectedNodeCount < 2) {
    return null;
  }

  const canDistribute = selectedNodeCount >= 3;

  return (
    <TooltipProvider>
      <div
        role="toolbar"
        aria-label="Multi-selection actions"
        className={cn(
          'fixed bottom-[68px] left-1/2 z-30 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 overflow-x-auto px-2 py-1.5',
          FLOATING_SURFACE_CLASS
        )}
      >
        <Badge
          variant="accent"
          className="mr-1 h-6 rounded-xl px-2.5 text-[11px] whitespace-nowrap"
        >
          {selectedNodeCount} selected
        </Badge>

        <ToolbarActionButton
          label="Wrap in Zone"
          icon={SquareDashed}
          onClick={() => wrapSelectionInZone()}
        />

        <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

        <ToolbarActionButton
          label="Align Iso X"
          icon={AlignCenterHorizontal}
          onClick={() => alignSelectedNodes('x')}
        />
        <ToolbarActionButton
          label="Align Iso Y"
          icon={AlignCenterVertical}
          onClick={() => alignSelectedNodes('y')}
        />
        <ToolbarActionButton
          label="Distribute X"
          tooltip={canDistribute ? 'Distribute X' : 'Distribute X (select 3+ nodes)'}
          icon={AlignHorizontalSpaceAround}
          disabled={!canDistribute}
          onClick={() => distributeSelectedNodes('x')}
        />
        <ToolbarActionButton
          label="Distribute Y"
          tooltip={canDistribute ? 'Distribute Y' : 'Distribute Y (select 3+ nodes)'}
          icon={AlignVerticalSpaceAround}
          disabled={!canDistribute}
          onClick={() => distributeSelectedNodes('y')}
        />

        <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

        <ToolbarActionButton
          label="Bring to Front"
          icon={BringToFront}
          onClick={() => reorderSelection('front')}
        />
        <ToolbarActionButton
          label="Send to Back"
          icon={SendToBack}
          onClick={() => reorderSelection('back')}
        />

        <div aria-hidden="true" className="mx-0.5 h-5 w-px bg-[var(--border-subtle)]" />

        <ToolbarActionButton
          label="Delete"
          tooltip="Delete selection"
          icon={Trash2}
          danger
          onClick={deleteSelection}
        />
      </div>
    </TooltipProvider>
  );
};
