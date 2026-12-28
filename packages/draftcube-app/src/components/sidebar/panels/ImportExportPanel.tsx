import {
  detectInfraFormat,
  type EncodedSnapshotResult,
  type InfraFormat,
  type InfraImportResult,
  importInfrastructure,
  SOFT_URL_WARNING_CHARS
} from '@draftcube/core';
import {
  AlertTriangle,
  Boxes,
  Check,
  Clipboard,
  Copy,
  FileCode2,
  FileImage,
  FileJson,
  FolderPlus,
  Layers,
  Link2,
  Upload,
  X
} from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  SectionLabel,
  SegmentedControl,
  Separator,
  Switch
} from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import {
  copyDiagramPngToClipboard,
  copyDiagramSvgToClipboard,
  exportDiagramJsonFile,
  exportDiagramPngFile,
  exportDiagramSvgFile
} from '@/services/exportService';
import { buildShareUrl, copyShareLinkToClipboard } from '@/services/shareService';
import { useEditorStore } from '@/store/editorStore';

const COPIED_RESET_DELAY_MS = 2000;

type IoTab = 'diagram' | 'infrastructure';

const INFRA_FORMAT_LABELS: Record<InfraFormat, string> = {
  compose: 'Compose Spec (Docker / Podman)',
  quadlet: 'Podman Quadlets',
  kubernetes: 'Kubernetes / Helm YAML'
};

export interface ImportExportPanelProps {
  /** Optional callback invoked after an infrastructure import completes (e.g. close modal). */
  onComplete?: () => void;
}

/**
 * Vector SVG, 2x PNG, and JSON v2 export controls, one-click clipboard copy,
 * JSON v1/v2 importer, and declarative Compose / Podman / Kubernetes infrastructure importer.
 */
export const ImportExportPanel = ({ onComplete }: ImportExportPanelProps = {}) => {
  const document = useEditorStore((s) => s.document);
  const activeViewId = useEditorStore((s) => s.activeViewId);
  const theme = useEditorStore((s) => s.settings.theme);
  const showGrid = useEditorStore((s) => s.settings.showGrid);
  const projectFlatIcons = useEditorStore((s) => s.settings.projectFlatIcons);
  const showNodeDescriptions = useEditorStore((s) => s.settings.showNodeDescriptions);
  const importJsonText = useEditorStore((s) => s.importJsonText);
  const applyDocumentToActiveView = useEditorStore((s) => s.applyDocumentToActiveView);
  const createFromDocument = useEditorStore((s) => s.createFromDocument);
  const zoomToFit = useEditorStore((s) => s.zoomToFit);

  const [activeTab, setActiveTab] = useState<IoTab>('diagram');
  const [jsonInput, setJsonInput] = useState('');
  const [exportingPng, setExportingPng] = useState(false);
  const [copyingPng, setCopyingPng] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'svg' | 'png' | 'link' | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [stripCustomIcons, setStripCustomIcons] = useState(false);
  const [sharePreview, setSharePreview] = useState<{
    urlLength: number;
    encoded: EncodedSnapshotResult;
  } | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copyingLink, setCopyingLink] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Infrastructure importer state (ADR-0011)
  const [infraText, setInfraText] = useState('');
  const [infraFiles, setInfraFiles] = useState<Record<string, string>>({});
  const [includeVolumes, setIncludeVolumes] = useState(true);
  const [includeConfigResources, setIncludeConfigResources] = useState(false);
  const [importingInfra, setImportingInfra] = useState(false);
  const [infraFeedback, setInfraFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const infraFileInputRef = useRef<HTMLInputElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const scheduleCopiedReset = (kind: 'svg' | 'png' | 'link') => {
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    setCopiedKind(kind);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedKind(null);
    }, COPIED_RESET_DELAY_MS);
  };

  const hasCustomIcons = document.customIcons.length > 0;

  useEffect(() => {
    let cancelled = false;
    setShareError(null);
    void buildShareUrl(document, { stripCustomIcons })
      .then((res) => {
        if (!cancelled) {
          setSharePreview({ urlLength: res.url.length, encoded: res.encoded });
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setSharePreview(null);
          setShareError(
            error instanceof Error ? error.message : 'Unable to encode shareable link.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [document, stripCustomIcons]);

  const handleCopyShareLink = async () => {
    setShareError(null);
    setCopyingLink(true);
    try {
      const res = await copyShareLinkToClipboard(document, { stripCustomIcons });
      setSharePreview({ urlLength: res.url.length, encoded: res.encoded });
      scheduleCopiedReset('link');
    } catch (error) {
      setCopiedKind(null);
      setShareError(
        error instanceof Error ? error.message : 'Failed to copy share link to clipboard.'
      );
    } finally {
      setCopyingLink(false);
    }
  };

  const baseExportOptions = {
    viewId: activeViewId,
    theme,
    showGrid,
    projectFlatIcons,
    showNodeDescriptions
  };

  const handleCopySvg = async () => {
    setCopyError(null);
    try {
      await copyDiagramSvgToClipboard(document, baseExportOptions);
      scheduleCopiedReset('svg');
    } catch (error) {
      setCopiedKind(null);
      const message = error instanceof Error ? error.message : 'Failed to copy SVG to clipboard.';
      setCopyError(message);
    }
  };

  const handleCopyPng = async () => {
    setCopyError(null);
    setCopyingPng(true);
    try {
      await copyDiagramPngToClipboard(document, {
        ...baseExportOptions,
        scale: 2
      });
      scheduleCopiedReset('png');
    } catch (error) {
      setCopiedKind(null);
      const message = error instanceof Error ? error.message : 'Failed to copy PNG to clipboard.';
      setCopyError(message);
    } finally {
      setCopyingPng(false);
    }
  };

  const runImport = (rawText: string, sourceLabel: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setFeedback({ type: 'error', message: 'Please provide JSON content to import.' });
      return;
    }

    try {
      importJsonText(trimmed);
      const storeError = useEditorStore.getState().lastError;
      if (storeError) {
        setFeedback({ type: 'error', message: storeError });
        return;
      }
      setFeedback({ type: 'success', message: `Imported diagram from ${sourceLabel}.` });
      setJsonInput('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to import diagram JSON.';
      setFeedback({ type: 'error', message });
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const content = await file.text();
      runImport(content, file.name);
    } catch {
      setFeedback({ type: 'error', message: 'Could not read selected file.' });
    }
  };

  const handlePngExport = async () => {
    setExportingPng(true);
    try {
      await exportDiagramPngFile(document, {
        ...baseExportOptions,
        scale: 2
      });
      setFeedback({ type: 'success', message: 'Exported 2x PNG image.' });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'PNG export failed.';
      setFeedback({ type: 'error', message });
    } finally {
      setExportingPng(false);
    }
  };

  const infraFileNames = Object.keys(infraFiles);
  const hasInfraInput = infraText.trim().length > 0 || infraFileNames.length > 0;

  const detectedInfraFormat = useMemo(
    () =>
      hasInfraInput
        ? detectInfraFormat({
            ...(infraText.trim() ? { content: infraText } : {}),
            ...(infraFileNames.length > 0 ? { files: infraFiles } : {})
          })
        : null,
    [hasInfraInput, infraFileNames.length, infraFiles, infraText]
  );

  const infraPreview = useMemo<
    { result: InfraImportResult; error: null } | { result: null; error: string } | null
  >(() => {
    if (!hasInfraInput) return null;
    try {
      const result = importInfrastructure(
        {
          ...(infraText.trim() ? { content: infraText } : {}),
          ...(infraFileNames.length > 0 ? { files: infraFiles } : {})
        },
        {
          includeVolumes,
          includeConfigResources
        }
      );
      return { result, error: null };
    } catch (error) {
      return {
        result: null,
        error: error instanceof Error ? error.message : 'Unable to parse infrastructure manifest.'
      };
    }
  }, [
    hasInfraInput,
    includeConfigResources,
    includeVolumes,
    infraFileNames.length,
    infraFiles,
    infraText
  ]);

  const handleInfraFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (selected.length === 0) return;

    setInfraFeedback(null);
    try {
      const entries = await Promise.all(
        selected.map(async (file) => [file.name, await file.text()] as const)
      );
      setInfraFiles((prev) => {
        const next = { ...prev };
        for (const [name, text] of entries) {
          next[name] = text;
        }
        return next;
      });
    } catch {
      setInfraFeedback({ type: 'error', message: 'Could not read one or more selected files.' });
    }
  };

  const handleRemoveInfraFile = (filename: string) => {
    setInfraFiles((prev) => {
      const next = { ...prev };
      delete next[filename];
      return next;
    });
  };

  const handleCommitInfraImport = async (mode: 'active-view' | 'new-diagram') => {
    if (!infraPreview?.result) return;
    setInfraFeedback(null);
    setImportingInfra(true);
    try {
      const { document: importedDoc, summary } = infraPreview.result;
      if (mode === 'active-view') {
        applyDocumentToActiveView(importedDoc);
      } else {
        await createFromDocument(importedDoc);
      }
      if (typeof window !== 'undefined') {
        zoomToFit(window.innerWidth, window.innerHeight);
      }
      setInfraFeedback({
        type: 'success',
        message: `Imported ${summary.nodes} nodes, ${summary.zones} zones, and ${summary.connectors} connectors.`
      });
      setInfraText('');
      setInfraFiles({});
      onComplete?.();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Failed to import infrastructure diagram.';
      setInfraFeedback({ type: 'error', message });
    } finally {
      setImportingInfra(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <SegmentedControl
        variant="tablist"
        ariaLabel="Import and export mode"
        value={activeTab}
        onValueChange={setActiveTab}
        options={[
          {
            value: 'diagram',
            label: 'Export & JSON',
            icon: <FileJson className="h-3.5 w-3.5 shrink-0" />
          },
          {
            value: 'infrastructure',
            label: 'Infrastructure',
            icon: <Boxes className="h-3.5 w-3.5 shrink-0" />
          }
        ]}
      />

      {activeTab === 'diagram' ? (
        <div key="diagram" className="draftcube-tab-enter flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <SectionLabel>Share Link</SectionLabel>
              {sharePreview && (
                <Badge
                  variant={sharePreview.encoded.exceedsSoftLimit ? 'danger' : 'neutral'}
                  className="font-mono text-[10px]"
                >
                  {sharePreview.urlLength.toLocaleString()} chars
                </Badge>
              )}
            </div>

            {hasCustomIcons && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2.5 py-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    Exclude custom icons
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    Reduces link size by replacing custom icons with core defaults.
                  </p>
                </div>
                <Switch
                  checked={stripCustomIcons}
                  onCheckedChange={setStripCustomIcons}
                  ariaLabel="Exclude custom icons from share link"
                />
              </div>
            )}

            <Button
              variant="secondary"
              size="sm"
              className="justify-center"
              disabled={copyingLink || Boolean(shareError)}
              onClick={() => void handleCopyShareLink()}
            >
              {copiedKind === 'link' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  Copied Share Link
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  {copyingLink ? 'Encoding Link...' : 'Copy Share Link'}
                </>
              )}
            </Button>

            {sharePreview?.encoded.exceedsSoftLimit && !shareError && (
              <p className="flex items-start gap-1.5 text-[11px] text-amber-400">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  Link exceeds {SOFT_URL_WARNING_CHARS.toLocaleString()} characters; some chat apps
                  may truncate very long URLs.
                </span>
              </p>
            )}

            {shareError && (
              <p role="alert" className="text-[11px] text-rose-400">
                {shareError}
              </p>
            )}

            <p className="text-[10px] leading-relaxed text-[var(--text-muted)]">
              Diagram data is compressed into the URL fragment and never uploaded to a server.
              Anyone with the link can view it.
            </p>
          </div>

          <Separator />

          <div className="flex flex-col gap-1.5">
            <SectionLabel>Quick Copy</SectionLabel>
            <div className="grid grid-cols-2 gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                className="justify-center"
                onClick={() => void handleCopySvg()}
              >
                {copiedKind === 'svg' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied SVG
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Copy SVG
                  </>
                )}
              </Button>

              <Button
                variant="secondary"
                size="sm"
                className="justify-center"
                disabled={copyingPng}
                onClick={() => void handleCopyPng()}
              >
                {copiedKind === 'png' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copied PNG
                  </>
                ) : (
                  <>
                    <Clipboard className="h-3.5 w-3.5 text-emerald-400" />
                    {copyingPng ? 'Copying...' : 'Copy PNG (2×)'}
                  </>
                )}
              </Button>
            </div>

            {copyError && (
              <p
                role="alert"
                className="rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-400"
              >
                {copyError}
              </p>
            )}
          </div>

          <Separator />

          <div className="flex flex-col gap-1.5">
            <SectionLabel>Export Diagram</SectionLabel>
            <Button
              variant="secondary"
              size="md"
              className="justify-start"
              onClick={() => exportDiagramSvgFile(document, baseExportOptions)}
            >
              <FileCode2 className="h-4 w-4 text-[var(--accent)]" />
              Export SVG
            </Button>

            <Button
              variant="secondary"
              size="md"
              className="justify-start"
              disabled={exportingPng}
              onClick={() => void handlePngExport()}
            >
              <FileImage className="h-4 w-4 text-emerald-400" />
              {exportingPng ? 'Rendering PNG...' : 'Export PNG (2×)'}
            </Button>

            <Button
              variant="secondary"
              size="md"
              className="justify-start"
              onClick={() => exportDiagramJsonFile(document)}
            >
              <FileJson className="h-4 w-4 text-amber-400" />
              Export JSON v2
            </Button>
          </div>

          <Separator />

          <div className="flex flex-col gap-2">
            <SectionLabel>Import JSON (v1 or v2)</SectionLabel>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(event) => void handleFileChange(event)}
            />
            <Button
              variant="outline"
              size="md"
              className="justify-center"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              Upload JSON File
            </Button>

            <textarea
              value={jsonInput}
              onChange={(event) => setJsonInput(event.target.value)}
              placeholder="Or paste Draftcube v1 / v2 JSON here..."
              aria-label="Paste JSON diagram"
              rows={5}
              className={cn(
                'w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5',
                'font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]',
                'focus:border-[var(--accent)] focus:outline-none'
              )}
            />

            <Button
              variant="default"
              size="sm"
              disabled={jsonInput.trim().length === 0}
              onClick={() => runImport(jsonInput, 'pasted JSON')}
            >
              Import Pasted JSON
            </Button>

            {feedback && (
              <p
                role="status"
                className={cn(
                  'rounded-lg px-2.5 py-1.5 text-[11px]',
                  feedback.type === 'error'
                    ? 'bg-rose-500/15 text-rose-400'
                    : 'bg-emerald-500/15 text-emerald-400'
                )}
              >
                {feedback.message}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div key="infrastructure" className="draftcube-tab-enter flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <SectionLabel>Compose · Podman · Kubernetes</SectionLabel>
              {detectedInfraFormat && (
                <Badge variant="accent" className="text-[10px]">
                  {INFRA_FORMAT_LABELS[detectedInfraFormat]}
                </Badge>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              Upload or paste{' '}
              <span className="font-mono text-[var(--text-secondary)]">compose.yml</span>, Podman
              Quadlets (
              <span className="font-mono text-[var(--text-secondary)]">
                .container / .pod / .network
              </span>
              ),{' '}
              <span className="font-mono text-[var(--text-secondary)]">podman generate kube</span>,
              or Kubernetes /{' '}
              <span className="font-mono text-[var(--text-secondary)]">helm template</span> YAML.
              Secret and env values are never imported.
            </p>

            <input
              ref={infraFileInputRef}
              type="file"
              multiple
              accept=".yml,.yaml,.container,.pod,.network,.volume,.ini,.txt"
              className="hidden"
              onChange={(event) => void handleInfraFileChange(event)}
            />
            <Button
              variant="outline"
              size="md"
              className="justify-center"
              onClick={() => infraFileInputRef.current?.click()}
            >
              <Upload className="h-3.5 w-3.5" />
              Select Manifest File(s)
            </Button>

            {infraFileNames.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {infraFileNames.map((name) => (
                  <span
                    key={name}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]"
                  >
                    <span className="max-w-[160px] truncate">{name}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${name}`}
                      onClick={() => handleRemoveInfraFile(name)}
                      className="rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}

            <textarea
              value={infraText}
              onChange={(event) => {
                setInfraText(event.target.value);
                setInfraFeedback(null);
              }}
              placeholder="Or paste compose.yml, Podman Quadlets, or Kubernetes YAML here..."
              aria-label="Paste infrastructure manifest"
              rows={6}
              className={cn(
                'w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5',
                'font-mono text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]',
                'focus:border-[var(--accent)] focus:outline-none'
              )}
            />
          </div>

          <div className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-col">
                <span className="text-[11px] font-medium text-[var(--text-primary)]">
                  Include Volumes / PVCs
                </span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  Render named volumes and PersistentVolumeClaims as storage nodes
                </span>
              </div>
              <Switch
                checked={includeVolumes}
                onCheckedChange={setIncludeVolumes}
                ariaLabel="Include volumes and PVCs"
              />
            </div>

            {detectedInfraFormat === 'kubernetes' && (
              <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2">
                <div className="flex flex-col">
                  <span className="text-[11px] font-medium text-[var(--text-primary)]">
                    Include ConfigMaps & Secrets
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)]">
                    Names only — secret data values are always redacted
                  </span>
                </div>
                <Switch
                  checked={includeConfigResources}
                  onCheckedChange={setIncludeConfigResources}
                  ariaLabel="Include ConfigMaps and Secrets"
                />
              </div>
            )}
          </div>

          {infraPreview?.result && (
            <div
              data-testid="infra-import-preview"
              className="flex flex-col gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-2.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="font-semibold text-emerald-300">
                  Ready to import · {infraPreview.result.document.title}
                </span>
                <span className="font-mono text-[10px] text-emerald-200/90">
                  {infraPreview.result.summary.nodes} nodes · {infraPreview.result.summary.zones}{' '}
                  zones · {infraPreview.result.summary.connectors} links
                </span>
              </div>
              {infraPreview.result.warnings.length > 0 && (
                <ul className="space-y-0.5 text-[10px] text-amber-300">
                  {infraPreview.result.warnings.map((warning) => (
                    <li key={warning} className="flex items-start gap-1">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span>{warning}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {infraPreview?.error && (
            <p
              role="alert"
              className="rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-400"
            >
              {infraPreview.error}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={!infraPreview?.result || importingInfra}
              onClick={() => void handleCommitInfraImport('active-view')}
            >
              <Layers className="h-3.5 w-3.5" />
              Import to View
            </Button>
            <Button
              variant="default"
              size="sm"
              disabled={!infraPreview?.result || importingInfra}
              onClick={() => void handleCommitInfraImport('new-diagram')}
            >
              <FolderPlus className="h-3.5 w-3.5" />
              New Diagram
            </Button>
          </div>

          {infraFeedback && (
            <p
              role="status"
              className={cn(
                'rounded-lg px-2.5 py-1.5 text-[11px]',
                infraFeedback.type === 'error'
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-emerald-500/15 text-emerald-400'
              )}
            >
              {infraFeedback.message}
            </p>
          )}
        </div>
      )}
    </div>
  );
};
