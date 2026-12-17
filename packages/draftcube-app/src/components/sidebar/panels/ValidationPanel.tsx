import { AlertCircle, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useEditorStore } from '@/store/editorStore';

/**
 * Displays live `@draftcube/core` validation errors and warnings with click-to-select support.
 */
export const ValidationPanel = () => {
  const validationIssues = useEditorStore((s) => s.validationIssues);
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const setSelection = useEditorStore((s) => s.setSelection);

  const activeView = document.views.find((v) => v.id === activeViewId) ?? document.views[0];

  const selectElementById = (elementId: string) => {
    if (!activeView) return;

    if (activeView.items.some((item) => item.id === elementId)) {
      setSelection({ nodeIds: [elementId], zoneIds: [], connectorIds: [], textBoxIds: [] });
      return;
    }
    if (activeView.zones.some((zone) => zone.id === elementId)) {
      setSelection({ nodeIds: [], zoneIds: [elementId], connectorIds: [], textBoxIds: [] });
      return;
    }
    if (activeView.connectors.some((conn) => conn.id === elementId)) {
      setSelection({ nodeIds: [], zoneIds: [], connectorIds: [elementId], textBoxIds: [] });
      return;
    }
    if (activeView.textBoxes.some((tb) => tb.id === elementId)) {
      setSelection({ nodeIds: [], zoneIds: [], connectorIds: [], textBoxIds: [elementId] });
    }
  };

  if (validationIssues.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-6 text-center">
        <CheckCircle2 className="h-7 w-7 text-emerald-400" />
        <p className="text-xs font-semibold text-emerald-400">Diagram is valid</p>
        <p className="text-[11px] text-[var(--text-secondary)]">
          No schema or referential integrity issues detected.
        </p>
      </div>
    );
  }

  const errorCount = validationIssues.filter((issue) => issue.severity === 'error').length;
  const warningCount = validationIssues.length - errorCount;

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2 text-[11px]">
        {errorCount > 0 && <Badge variant="danger">{errorCount} errors</Badge>}
        {warningCount > 0 && <Badge variant="neutral">{warningCount} warnings</Badge>}
      </div>

      <ul className="flex flex-col gap-1.5">
        {validationIssues.map((issue, idx) => {
          const isError = issue.severity === 'error';
          const Icon = isError ? AlertCircle : AlertTriangle;
          const clickable = Boolean(issue.elementId);

          return (
            <li key={`${issue.code}-${issue.path ?? ''}-${issue.elementId ?? idx}`}>
              <button
                type="button"
                disabled={!clickable}
                onClick={() => {
                  if (issue.elementId) {
                    selectElementById(issue.elementId);
                  }
                }}
                className={cn(
                  'flex w-full items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5 text-left transition-colors',
                  clickable
                    ? 'hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] cursor-pointer'
                    : 'cursor-default opacity-90'
                )}
              >
                <Icon
                  className={cn(
                    'mt-0.5 h-4 w-4 shrink-0',
                    isError ? 'text-rose-400' : 'text-amber-400'
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                      {issue.code}
                    </span>
                    <Badge variant={isError ? 'danger' : 'neutral'} className="text-[10px]">
                      {issue.severity}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs leading-snug text-[var(--text-primary)]">
                    {issue.message}
                  </p>
                  {issue.path && (
                    <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {issue.path}
                    </p>
                  )}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
