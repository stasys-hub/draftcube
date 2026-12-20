import { ModalDialog } from '@/components/ui/primitives';
import { useEditorStore } from '@/store/editorStore';

interface ShortcutEntry {
  keys: string;
  description: string;
}

interface ShortcutGroup {
  title: string;
  entries: readonly ShortcutEntry[];
}

const LEFT_COLUMN: readonly ShortcutGroup[] = [
  {
    title: 'Canvas Tools',
    entries: [
      { keys: 'V', description: 'Select tool' },
      { keys: 'H', description: 'Pan tool' },
      { keys: 'N', description: 'Place Node tool' },
      { keys: 'R', description: 'Draw Zone tool' },
      { keys: 'C', description: 'Connector tool' },
      { keys: 'T', description: 'Text Box tool' }
    ]
  },
  {
    title: 'Navigation',
    entries: [
      { keys: 'Two-Finger Swipe', description: 'Pan canvas (Trackpad)' },
      { keys: 'Pinch / Scroll', description: 'Zoom to cursor' },
      { keys: 'Space + Drag', description: 'Temporary pan' },
      { keys: 'Middle Drag', description: 'Pan canvas' },
      { keys: 'Enter', description: 'Zoom into linked detail view' },
      { keys: 'Alt + ↑', description: 'Zoom out to parent view' }
    ]
  }
];

const RIGHT_COLUMN: readonly ShortcutGroup[] = [
  {
    title: 'History & Clipboard',
    entries: [
      { keys: '⌘Z', description: 'Undo' },
      { keys: '⇧⌘Z', description: 'Redo' },
      { keys: '⌘C', description: 'Copy selection' },
      { keys: '⌘V', description: 'Paste clipboard' },
      { keys: '⌘D', description: 'Duplicate selection' },
      { keys: '⌘A', description: 'Select all elements' }
    ]
  },
  {
    title: 'Editing & Shell',
    entries: [
      { keys: 'Delete / Backspace', description: 'Delete selection' },
      { keys: 'Arrow Keys', description: 'Nudge selection by 1 tile' },
      { keys: 'Ctrl / Alt + Drag Zone', description: 'Move zone without inner nodes' },
      { keys: '⌘S', description: 'Save diagram' },
      { keys: '⌘K', description: 'Open Command Palette' },
      { keys: '⌘\\', description: 'Toggle workspace panel' },
      { keys: '⇧P', description: 'Start presentation mode' },
      { keys: 'Escape', description: 'Cancel drag / exit tool / deselect' }
    ]
  }
];

const ShortcutSection = ({ group }: { group: ShortcutGroup }) => (
  <div className="flex flex-col gap-1.5">
    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
      {group.title}
    </h3>
    <ul className="flex flex-col gap-1">
      {group.entries.map((entry) => (
        <li
          key={entry.keys}
          className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-2.5 py-1.5 text-xs"
        >
          <span className="text-[var(--text-primary)]">{entry.description}</span>
          <kbd className="shrink-0 rounded bg-[var(--surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--accent)]">
            {entry.keys}
          </kbd>
        </li>
      ))}
    </ul>
  </div>
);

/**
 * Two-column keyboard shortcuts reference modal dialog.
 */
export const ShortcutsDialog = () => {
  const open = useEditorStore((s) => s.activeModal === 'shortcuts');
  const setActiveModal = useEditorStore((s) => s.setActiveModal);

  return (
    <ModalDialog
      open={open}
      onOpenChange={(nextOpen) => setActiveModal(nextOpen ? 'shortcuts' : null)}
      title="Keyboard Shortcuts"
      description="Desktop diagramming and navigation controls"
      className="max-w-2xl"
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-4">
          {LEFT_COLUMN.map((group) => (
            <ShortcutSection key={group.title} group={group} />
          ))}
        </div>
        <div className="flex flex-col gap-4">
          {RIGHT_COLUMN.map((group) => (
            <ShortcutSection key={group.title} group={group} />
          ))}
        </div>
      </div>
    </ModalDialog>
  );
};
