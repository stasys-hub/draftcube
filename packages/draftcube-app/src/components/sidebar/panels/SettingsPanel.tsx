import { FileText, Grid3x3, Hand, Layers, Moon, MousePointer2, Network, Sun } from 'lucide-react';
import { SectionLabel, SegmentedControl, Separator, Switch } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';
import type { ConnectorLabelMode, ThemeMode, WheelBehavior } from '@/types/editor';

const THEME_OPTIONS = [
  { value: 'dark' as ThemeMode, label: 'Dark', icon: <Moon className="h-3.5 w-3.5" /> },
  { value: 'light' as ThemeMode, label: 'Light', icon: <Sun className="h-3.5 w-3.5" /> }
] as const;

const WHEEL_BEHAVIOR_OPTIONS = [
  { value: 'auto' as WheelBehavior, label: 'Auto' },
  { value: 'trackpad' as WheelBehavior, label: 'Trackpad' },
  { value: 'mouse' as WheelBehavior, label: 'Mouse' }
] as const;

const WHEEL_BEHAVIOR_HINTS: Readonly<Record<WheelBehavior, string>> = {
  auto: 'Two-finger swipe pans; pinch or mouse wheel zooms',
  trackpad: 'Two-finger swipe pans; pinch or ⌘/Ctrl+scroll zooms',
  mouse: 'Scroll wheel zooms to cursor; Space+drag or middle-drag pans'
};

const CONNECTOR_LABEL_MODE_OPTIONS = [
  { value: 'compact' as ConnectorLabelMode, label: 'Compact' },
  { value: 'full' as ConnectorLabelMode, label: 'Full' },
  { value: 'hover' as ConnectorLabelMode, label: 'Hover' }
] as const;

const CONNECTOR_LABEL_MODE_HINTS: Readonly<Record<ConnectorLabelMode, string>> = {
  compact: 'Prefer speed tag on pills; full details on hover',
  full: 'Show both description and speed on pills',
  hover: 'Show connector pills only on hover or selection'
};

/**
 * Workspace appearance and canvas interaction preferences panel.
 */
export const SettingsPanel = () => {
  const settings = useEditorStore((s) => s.settings);
  const updateSettings = useEditorStore((s) => s.updateSettings);
  const showNetworkBadges = useEditorStore((s) => s.showNetworkBadges);
  const setShowNetworkBadges = useEditorStore((s) => s.setShowNetworkBadges);
  const connectorLabelMode = useEditorStore((s) => s.connectorLabelMode);
  const setConnectorLabelMode = useEditorStore((s) => s.setConnectorLabelMode);

  return (
    <div className="flex flex-col gap-4">
      {/* Theme selector */}
      <div className="flex flex-col gap-1.5">
        <SectionLabel>Theme</SectionLabel>
        <SegmentedControl
          ariaLabel="Theme"
          options={THEME_OPTIONS}
          value={settings.theme}
          onValueChange={(theme) => updateSettings({ theme })}
        />
      </div>

      <Separator />

      {/* Isometric grid toggle */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Grid3x3 className="h-4 w-4 text-[var(--text-secondary)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">Show Isometric Grid</p>
            <p className="text-[11px] text-[var(--text-muted)]">Render tile snap guidelines</p>
          </div>
        </div>
        <Switch
          checked={settings.showGrid}
          onCheckedChange={(showGrid) => updateSettings({ showGrid })}
          ariaLabel="Show Isometric Grid"
        />
      </div>

      {/* Optional 2.5D isometric projection for flat 2D icons */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[var(--text-secondary)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">
              2.5D Project Flat Icons
            </p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Project 2D logos onto isometric tiles
            </p>
          </div>
        </div>
        <Switch
          checked={settings.projectFlatIcons}
          onCheckedChange={(projectFlatIcons) => updateSettings({ projectFlatIcons })}
          ariaLabel="2.5D Project Flat Icons"
        />
      </div>

      {/* Optional node description display beneath title pills */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-[var(--text-secondary)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">Show Node Descriptions</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Display descriptions beneath node titles
            </p>
          </div>
        </div>
        <Switch
          checked={settings.showNodeDescriptions}
          onCheckedChange={(showNodeDescriptions) => updateSettings({ showNodeDescriptions })}
          ariaLabel="Show Node Descriptions"
        />
      </div>

      {/* Optional network badges (zone VLAN/CIDR and node IP/sub-labels) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Network className="h-4 w-4 text-[var(--text-secondary)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">Show network badges</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Show zone VLAN/CIDR and node IP labels
            </p>
          </div>
        </div>
        <Switch
          checked={showNetworkBadges}
          onCheckedChange={setShowNetworkBadges}
          ariaLabel="Show network badges"
        />
      </div>

      {/* Connector label pill density */}
      <div className="flex flex-col gap-1.5">
        <SectionLabel>Connector labels</SectionLabel>
        <SegmentedControl
          ariaLabel="Connector labels"
          options={CONNECTOR_LABEL_MODE_OPTIONS}
          value={connectorLabelMode}
          onValueChange={setConnectorLabelMode}
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          {CONNECTOR_LABEL_MODE_HINTS[connectorLabelMode]}
        </p>
      </div>

      <Separator />

      {/* Trackpad & scroll wheel navigation behavior */}
      <div className="flex flex-col gap-1.5">
        <SectionLabel>Scroll & Trackpad</SectionLabel>
        <SegmentedControl
          ariaLabel="Scroll & Trackpad"
          options={WHEEL_BEHAVIOR_OPTIONS}
          value={settings.wheelBehavior}
          onValueChange={(wheelBehavior) => updateSettings({ wheelBehavior })}
        />
        <p className="text-[11px] text-[var(--text-muted)]">
          {WHEEL_BEHAVIOR_HINTS[settings.wheelBehavior]}
        </p>
      </div>

      <Separator />

      {/* Empty canvas drag behavior */}
      <div className="flex flex-col gap-1.5">
        <SectionLabel>Empty Canvas Drag</SectionLabel>
        <button
          type="button"
          onClick={() => updateSettings({ emptyDragBehavior: 'marquee' })}
          aria-pressed={settings.emptyDragBehavior === 'marquee'}
          className={cn(
            'flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
            settings.emptyDragBehavior === 'marquee'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
              : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]'
          )}
        >
          <MousePointer2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">Marquee Multi-Select</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Drag on empty canvas to box-select items
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => updateSettings({ emptyDragBehavior: 'pan' })}
          aria-pressed={settings.emptyDragBehavior === 'pan'}
          className={cn(
            'flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition-colors cursor-pointer',
            settings.emptyDragBehavior === 'pan'
              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
              : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] hover:bg-[var(--surface-hover)]'
          )}
        >
          <Hand className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
          <div>
            <p className="text-xs font-medium text-[var(--text-primary)]">Pan Canvas</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Drag on empty canvas to move the viewport
            </p>
          </div>
        </button>
      </div>
    </div>
  );
};
