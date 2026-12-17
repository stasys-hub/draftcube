import { ModalDialog } from '@/components/ui/primitives';
import { useEditorStore } from '@/store/editorStore';
import { DiagramsPanel } from './panels/DiagramsPanel';
import { ImportExportPanel } from './panels/ImportExportPanel';
import { SettingsPanel } from './panels/SettingsPanel';

/**
 * Hosts task-focused workspace modals (`Diagrams & Templates`, `Import / Export`, `Settings`)
 * launched from the unified Brand App Menu or Command Palette (ADR-0009).
 */
export const WorkspaceModals = () => {
  const activeModal = useEditorStore((s) => s.activeModal);
  const setActiveModal = useEditorStore((s) => s.setActiveModal);

  const close = () => setActiveModal(null);

  return (
    <>
      <ModalDialog
        open={activeModal === 'diagrams'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Diagrams & Templates"
        description="Switch saved diagrams, create new workspaces, or apply starter architecture templates."
        className="max-w-xl"
      >
        <DiagramsPanel onComplete={close} />
      </ModalDialog>

      <ModalDialog
        open={activeModal === 'io'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Import / Export"
        description="Export SVG, 2× PNG, or JSON v2, or import JSON and Compose / Podman / Kubernetes manifests."
        className="max-w-lg"
      >
        <ImportExportPanel onComplete={close} />
      </ModalDialog>

      <ModalDialog
        open={activeModal === 'settings'}
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title="Workspace Settings"
        description="Appearance, isometric grid, flat icon projection, and canvas drag preferences."
        className="max-w-md"
      >
        <SettingsPanel />
      </ModalDialog>
    </>
  );
};
