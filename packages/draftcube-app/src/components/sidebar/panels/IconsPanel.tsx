import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Grid,
  Loader2,
  Package,
  Search,
  ShieldCheck,
  Trash2,
  Upload
} from 'lucide-react';
import type React from 'react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Badge,
  Button,
  Input,
  SectionLabel,
  Separator,
  Tooltip,
  TooltipProvider
} from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import {
  getAllIconPacks,
  getIconPacksVersion,
  importCustomIconFile,
  type RegisteredIconPack,
  searchCatalogIcons,
  subscribeIconPacks
} from '@/services/iconPacks';
import {
  CURATED_PACK_CATALOG,
  type CuratedPackDefinition,
  fetchIconifyIconAsCustomIcon,
  hydrateInstalledPacks,
  type IconifySearchResult,
  installPack,
  type OpenIconifyPrefix,
  searchOpenIconifyIcons,
  uninstallPack
} from '@/services/packInstaller';
import { useEditorStore } from '@/store/editorStore';
import type { IconCatalogEntry } from '@/types/editor';

type IconsTab = 'library' | 'packs' | 'online';

interface PrefixFilterOption {
  id: OpenIconifyPrefix | 'all';
  label: string;
}

const ONLINE_PREFIX_FILTERS: readonly PrefixFilterOption[] = [
  { id: 'all', label: 'All Open' },
  { id: 'simple-icons', label: 'Simple Icons (CC0)' },
  { id: 'logos', label: 'Logos (CC0)' },
  { id: 'devicon', label: 'Devicon (MIT)' },
  { id: 'carbon', label: 'Carbon (Apache-2.0)' },
  { id: 'tabler', label: 'Tabler (MIT)' },
  { id: 'lucide', label: 'Lucide (ISC)' }
];

const ONLINE_SEARCH_DEBOUNCE_MS = 280;

const formatDisplayName = (slug: string): string => {
  return slug
    .split(/[-_]+/)
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
};

const formatPackPillLabel = (pack: RegisteredIconPack): string => {
  switch (pack.id) {
    case 'open-tech-logos':
      return 'Open Tech';
    case 'cloud-native-isometric':
      return 'Cloud Native';
    case 'simple-icons-infra':
      return 'Simple Icons';
    default:
      return pack.name;
  }
};

interface LibraryTabProps {
  packs: readonly RegisteredIconPack[];
}

const LibraryTab = ({ packs }: LibraryTabProps) => {
  const customIcons = useEditorStore((s) => s.document.customIcons);
  const activeIconId = useEditorStore((s) => s.activeIconId);
  const tool = useEditorStore((s) => s.tool);
  const setActiveIconId = useEditorStore((s) => s.setActiveIconId);
  const setTool = useEditorStore((s) => s.setTool);
  const addCustomIcon = useEditorStore((s) => s.addCustomIcon);
  const removeCustomIcon = useEditorStore((s) => s.removeCustomIcon);

  const [query, setQuery] = useState('');
  const [selectedPackFilter, setSelectedPackFilter] = useState<string>('all');
  const [isDragging, setIsDragging] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const searchedIcons = useMemo(() => {
    void packs;
    return searchCatalogIcons(query, customIcons);
  }, [query, customIcons, packs]);

  const optionalPacks = useMemo(() => packs.filter((pack) => pack.id !== 'core'), [packs]);
  const registeredPackIds = useMemo(() => new Set(packs.map((pack) => pack.id)), [packs]);
  const removableCustomIds = useMemo(() => {
    const packIconIds = new Set<string>();
    for (const pack of packs) {
      for (const packIcon of pack.icons) {
        packIconIds.add(packIcon.id);
      }
    }
    const removable = new Set<string>();
    for (const custom of customIcons) {
      if (!packIconIds.has(custom.id)) {
        removable.add(custom.id);
      }
    }
    return removable;
  }, [packs, customIcons]);

  const filterPills = useMemo(() => {
    const pills: Array<{ id: string; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'core', label: 'Core' }
    ];
    for (const pack of optionalPacks) {
      pills.push({ id: pack.id, label: formatPackPillLabel(pack) });
    }
    pills.push({ id: 'custom', label: 'Custom' });
    return pills;
  }, [optionalPacks]);

  const activeFilter = filterPills.some((pill) => pill.id === selectedPackFilter)
    ? selectedPackFilter
    : 'all';

  const filteredIcons = useMemo(() => {
    if (activeFilter === 'all') {
      return searchedIcons;
    }
    if (activeFilter === 'custom') {
      return searchedIcons.filter(
        (icon) => icon.packId === 'custom' || !registeredPackIds.has(icon.packId)
      );
    }
    return searchedIcons.filter((icon) => icon.packId === activeFilter);
  }, [searchedIcons, activeFilter, registeredPackIds]);

  const handleSelectIcon = (icon: IconCatalogEntry) => {
    if (
      icon.url &&
      icon.packId !== 'core' &&
      !customIcons.some((existing) => existing.id === icon.id)
    ) {
      addCustomIcon({
        id: icon.id,
        name: icon.name,
        url: icon.url,
        collection: icon.packId,
        isIsometric: icon.isIsometric ?? true
      });
    }
    setActiveIconId(icon.id);
    setTool('node');
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file) return;

    try {
      const imported = await importCustomIconFile(file);
      addCustomIcon(imported);
      setActiveIconId(imported.id);
      setTool('node');
      setUploadStatus({ type: 'success', message: `Imported "${imported.name}"` });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to import icon file.';
      setUploadStatus({ type: 'error', message });
    }
  };

  const hasFileDrag = (event: React.DragEvent): boolean =>
    Array.from(event.dataTransfer.types).includes('Files');

  const handleDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragging(false);
    }
  };

  const handleDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if (!hasFileDrag(event)) return;
    event.preventDefault();
    setIsDragging(false);
    void handleFiles(event.dataTransfer.files);
  };

  return (
    <section
      aria-label="Icon library"
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-col gap-2.5"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".png,.svg,image/png,image/svg+xml"
        aria-label="Custom icon file input"
        className="hidden"
        onChange={(event) => {
          void handleFiles(event.target.files);
          event.target.value = '';
        }}
      />

      {/* Sticky search, inline upload trigger, and single-row pack filters */}
      <div className="sticky top-0 z-10 -mx-3 -mt-2.5 flex flex-col gap-2 bg-[var(--surface-rail)]/95 px-3 pb-2 pt-2.5 backdrop-blur-md">
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-[var(--text-muted)]" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search icons..."
              aria-label="Search icons"
              className="pl-8"
            />
          </div>
          <Tooltip label="Upload PNG or SVG icon" side="top">
            <Button
              variant="secondary"
              size="icon"
              aria-label="Upload PNG or SVG icon"
              onClick={() => fileInputRef.current?.click()}
              className="shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
            </Button>
          </Tooltip>
        </div>

        <fieldset
          className="m-0 flex flex-nowrap gap-1 overflow-x-auto border-0 p-0 pb-0.5"
          aria-label="Filter icons by pack"
        >
          {filterPills.map((pill) => {
            const active = activeFilter === pill.id;
            return (
              <button
                key={pill.id}
                type="button"
                onClick={() => setSelectedPackFilter(pill.id)}
                className={cn(
                  'shrink-0 rounded-lg px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap',
                  active
                    ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                    : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                {pill.label}
              </button>
            );
          })}
        </fieldset>

        {uploadStatus && (
          <p
            role="status"
            className={cn(
              'rounded-lg px-2 py-1 text-[11px]',
              uploadStatus.type === 'error'
                ? 'bg-rose-500/15 text-rose-400'
                : 'bg-emerald-500/15 text-emerald-400'
            )}
          >
            {uploadStatus.message}
          </p>
        )}
      </div>

      {/* Full-panel drag-over overlay for PNG/SVG uploads */}
      {isDragging && (
        <div
          role="status"
          className="pointer-events-none sticky top-14 z-20 flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface-rail)]/95 p-5 text-center shadow-lg backdrop-blur-md"
        >
          <Upload className="h-5 w-5 text-[var(--accent)]" />
          <p className="text-xs font-semibold text-[var(--text-primary)]">
            Drop PNG or SVG icon to import
          </p>
        </div>
      )}

      {/* Icon grid */}
      <div className="grid grid-cols-3 gap-1.5">
        {filteredIcons.map((icon) => {
          const isSelected = activeIconId === icon.id;
          const isRemovable = removableCustomIds.has(icon.id);
          const isFlat2D = icon.isIsometric === false;
          return (
            <div key={icon.id} className="group relative">
              <button
                type="button"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData('application/x-draftcube-icon', icon.id);
                  event.dataTransfer.setData('text/plain', icon.id);
                  event.dataTransfer.effectAllowed = 'copy';
                  useEditorStore.getState().setDraggingIconId(icon.id);
                }}
                onDragEnd={() => {
                  useEditorStore.getState().setDraggingIconId(null);
                }}
                onClick={() => handleSelectIcon(icon)}
                aria-pressed={isSelected && tool === 'node'}
                title={icon.name}
                className={cn(
                  'flex h-full w-full flex-col items-center justify-start gap-1.5 rounded-xl border px-1.5 py-2 text-center transition-colors cursor-grab active:cursor-grabbing',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                  isSelected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                )}
              >
                {icon.url ? (
                  <div
                    className={cn(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg',
                      isFlat2D
                        ? 'bg-[var(--surface-icon-badge)] p-1 shadow-xs ring-1 ring-black/5'
                        : ''
                    )}
                  >
                    <img
                      src={icon.url}
                      alt={icon.name}
                      draggable={false}
                      className="h-full w-full object-contain"
                    />
                  </div>
                ) : (
                  <span
                    style={{
                      backgroundColor: `${icon.accentColor}22`,
                      borderColor: `${icon.accentColor}66`,
                      color: icon.accentColor
                    }}
                    className="flex h-8 w-10 shrink-0 items-center justify-center rounded-md border font-mono text-[10px] font-bold"
                  >
                    {icon.glyph ?? icon.name.slice(0, 3).toUpperCase()}
                  </span>
                )}
                <span className="line-clamp-2 w-full text-[10px] font-medium leading-tight">
                  {icon.name}
                </span>
              </button>

              {isRemovable && (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    removeCustomIcon(icon.id);
                  }}
                  aria-label={`Remove ${icon.name}`}
                  title={`Remove ${icon.name} from local library`}
                  className={cn(
                    'absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)] opacity-0 shadow-xs transition-opacity cursor-pointer',
                    'hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-400',
                    'focus-visible:opacity-100 group-hover:opacity-100'
                  )}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {filteredIcons.length === 0 && (
        <p className="py-3 text-center text-xs text-[var(--text-muted)]">
          {query.trim()
            ? `No icons match "${query.trim()}".`
            : 'No icons available in this filter yet.'}
        </p>
      )}

      <Separator />

      {/* Compact installed-pack attribution footer */}
      <div className="flex flex-col gap-1.5">
        <SectionLabel>Active Packs &amp; Licenses</SectionLabel>
        {packs.map((pack) => (
          <div
            key={pack.id}
            className="flex items-center justify-between gap-2 rounded-lg bg-[var(--surface-subtle)] px-2.5 py-1.5 text-[11px]"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-[var(--text-primary)]">{pack.name}</p>
              {pack.attribution && (
                <p className="truncate text-[10px] text-[var(--text-muted)]">{pack.attribution}</p>
              )}
            </div>
            {pack.licenseUrl ? (
              <a
                href={pack.licenseUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 hover:opacity-85"
                title={`View ${pack.license} license`}
              >
                <Badge variant="neutral" className="text-[10px]">
                  {pack.license}
                </Badge>
              </a>
            ) : (
              <Badge variant="neutral" className="shrink-0 text-[10px]">
                {pack.license}
              </Badge>
            )}
          </div>
        ))}
      </div>
    </section>
  );
};

interface PacksTabProps {
  packs: readonly RegisteredIconPack[];
  serverAvailable: boolean;
  hydrationError: string | null;
}

const PacksTab = ({ packs, serverAvailable, hydrationError }: PacksTabProps) => {
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [packError, setPackError] = useState<{ packId: string; message: string } | null>(null);

  const installedById = useMemo(() => {
    const map = new Map<string, RegisteredIconPack>();
    for (const pack of packs) {
      map.set(pack.id, pack);
    }
    return map;
  }, [packs]);

  const handleInstall = async (packDef: CuratedPackDefinition) => {
    setBusyPackId(packDef.id);
    setPackError(null);
    try {
      await installPack(packDef.id, { serverAvailable });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to install pack.';
      setPackError({ packId: packDef.id, message });
    } finally {
      setBusyPackId(null);
    }
  };

  const handleUninstall = async (packDef: CuratedPackDefinition) => {
    setBusyPackId(packDef.id);
    setPackError(null);
    try {
      await uninstallPack(packDef.id, { serverAvailable });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to remove pack.';
      setPackError({ packId: packDef.id, message });
    } finally {
      setBusyPackId(null);
    }
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>Optional Icon Packs</span>
        <span>{serverAvailable ? 'Server storage' : 'Browser local'}</span>
      </div>

      {hydrationError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-[11px] text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{hydrationError}</span>
        </div>
      )}

      {CURATED_PACK_CATALOG.map((packDef) => {
        const installed = installedById.get(packDef.id);
        const isBusy = busyPackId === packDef.id;
        const cardError = packError?.packId === packDef.id ? packError.message : null;

        return (
          <article
            key={packDef.id}
            className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <h3 className="truncate text-xs font-semibold text-[var(--text-primary)]">
                  {packDef.name}
                </h3>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <a
                    href={packDef.licenseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:opacity-85"
                    title={`License: ${packDef.license}`}
                  >
                    <Badge
                      variant={packDef.noDerivatives ? 'accent' : 'success'}
                      className="text-[10px]"
                    >
                      {packDef.license}
                    </Badge>
                  </a>
                  {installed && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      {installed.icons.length} icons
                    </span>
                  )}
                </div>
              </div>

              {installed ? (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={busyPackId !== null}
                  onClick={() => void handleUninstall(packDef)}
                  aria-label={`Remove ${packDef.name}`}
                >
                  {isBusy ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Trash2 className="h-3 w-3" />
                  )}
                  <span>Remove</span>
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="default"
                  disabled={busyPackId !== null}
                  onClick={() => void handleInstall(packDef)}
                  aria-label={`Install ${packDef.name}`}
                >
                  {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                  <span>{isBusy ? 'Installing...' : 'Install'}</span>
                </Button>
              )}
            </div>

            <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
              {packDef.description}
            </p>

            <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
              <span className="truncate">By {packDef.attribution}</span>
              <a
                href={packDef.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent)] hover:underline"
              >
                <span>Source</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            </div>

            {cardError && (
              <p role="alert" className="text-[11px] text-rose-400">
                {cardError}
              </p>
            )}
          </article>
        );
      })}

      <div className="flex items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle)] p-2.5 text-[10px] leading-relaxed text-[var(--text-muted)]">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
        <p>
          Non-redistributable sources (such as Flaticon) are excluded from automated packs. Use the{' '}
          <strong className="font-medium text-[var(--text-secondary)]">Library</strong> uploader for
          personal licensed SVG/PNG files.
        </p>
      </div>
    </div>
  );
};

const OnlineSearchTab = () => {
  const customIcons = useEditorStore((s) => s.document.customIcons);
  const activeIconId = useEditorStore((s) => s.activeIconId);
  const tool = useEditorStore((s) => s.tool);
  const setActiveIconId = useEditorStore((s) => s.setActiveIconId);
  const setTool = useEditorStore((s) => s.setTool);
  const addCustomIcon = useEditorStore((s) => s.addCustomIcon);
  const removeCustomIcon = useEditorStore((s) => s.removeCustomIcon);

  const [query, setQuery] = useState('');
  const [prefixFilter, setPrefixFilter] = useState<OpenIconifyPrefix | 'all'>('all');
  const [results, setResults] = useState<IconifySearchResult[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const importedIdSet = useMemo(() => new Set(customIcons.map((icon) => icon.id)), [customIcons]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      setErrorMsg(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    setIsSearching(true);
    setErrorMsg(null);

    const timer = setTimeout(() => {
      void searchOpenIconifyIcons(trimmed, prefixFilter, undefined, controller.signal)
        .then((hits) => {
          if (!cancelled) {
            setResults(hits);
            setIsSearching(false);
          }
        })
        .catch((error) => {
          if (cancelled || controller.signal.aborted) {
            return;
          }
          setResults([]);
          setErrorMsg(error instanceof Error ? error.message : 'Iconify search failed.');
          setIsSearching(false);
        });
    }, ONLINE_SEARCH_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, prefixFilter]);

  const handleImportResult = async (result: IconifySearchResult) => {
    setImportingId(result.fullId);
    setErrorMsg(null);
    try {
      const customIcon = await fetchIconifyIconAsCustomIcon(result);
      addCustomIcon(customIcon);
      setActiveIconId(customIcon.id);
      setTool('node');
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : 'Failed to import online icon.');
    } finally {
      setImportingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-[var(--text-muted)]" />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search 10,000+ open icons (e.g. postgres, kafka, aws, server)..."
          aria-label="Search open Iconify icons"
          className="pl-8"
        />
      </div>

      {/* Prefix allowlist filter pills */}
      <fieldset
        className="m-0 flex flex-wrap gap-1 border-0 p-0"
        aria-label="Filter open icon collections"
      >
        {ONLINE_PREFIX_FILTERS.map((option) => {
          const active = prefixFilter === option.id;
          return (
            <button
              key={option.id}
              type="button"
              onClick={() => setPrefixFilter(option.id)}
              className={cn(
                'rounded-lg px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer',
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-foreground)]'
                  : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              )}
            >
              {option.label}
            </button>
          );
        })}
      </fieldset>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!query.trim() && (
        <p className="py-4 text-center text-[11px] leading-relaxed text-[var(--text-muted)]">
          Search verified open-license Iconify sets (CC0-1.0, MIT, Apache-2.0, ISC). Click any icon
          to sanitize and stamp it onto your diagram.
        </p>
      )}

      {isSearching && (
        <div className="flex items-center justify-center gap-2 py-6 text-xs text-[var(--text-secondary)]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Searching open Iconify collections...</span>
        </div>
      )}

      {!isSearching && query.trim() && results.length === 0 && !errorMsg && (
        <p className="py-4 text-center text-xs text-[var(--text-muted)]">
          No open-license icons found for &ldquo;{query.trim()}&rdquo;.
        </p>
      )}

      {!isSearching && results.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {results.map((result) => {
            const targetId = `iconify:${result.fullId}`;
            const isSelected = activeIconId === targetId;
            const isSaved = importedIdSet.has(targetId);
            const isImporting = importingId === result.fullId;
            const displayLabel = formatDisplayName(result.name);

            return (
              <div key={result.fullId} className="group relative">
                <button
                  type="button"
                  disabled={importingId !== null}
                  onClick={() => void handleImportResult(result)}
                  aria-pressed={isSelected && tool === 'node'}
                  title={`${displayLabel} (${result.setName} · ${result.license})`}
                  className={cn(
                    'flex w-full flex-col items-center gap-1 rounded-xl border p-2 text-center transition-colors cursor-pointer',
                    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
                    'disabled:opacity-60',
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                  )}
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--surface-icon-badge)] p-1 shadow-xs ring-1 ring-black/5">
                    {isImporting ? (
                      <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
                    ) : (
                      <img
                        src={result.previewUrl}
                        alt={displayLabel}
                        loading="lazy"
                        className="h-full w-full object-contain"
                      />
                    )}
                  </div>
                  <span className="w-full truncate text-[10px] font-medium">{displayLabel}</span>
                  <Badge
                    variant={isSaved ? 'success' : 'neutral'}
                    className="px-1 py-0 text-[9px] font-normal"
                  >
                    {isSaved ? 'Saved' : result.license}
                  </Badge>
                </button>

                {isSaved && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      removeCustomIcon(targetId);
                    }}
                    aria-label={`Remove ${displayLabel}`}
                    title={`Remove ${displayLabel} from local library`}
                    className={cn(
                      'absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--surface-elevated)] text-[var(--text-muted)] opacity-0 shadow-xs transition-opacity cursor-pointer',
                      'hover:border-rose-500/40 hover:bg-rose-500/15 hover:text-rose-400',
                      'focus-visible:opacity-100 group-hover:opacity-100'
                    )}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

/**
 * Icon library, optional pack manager, custom PNG/SVG uploader, and open-license Iconify browser.
 */
export const IconsPanel = () => {
  const serverAvailable = useEditorStore((s) => s.serverAvailable);
  const packsVersion = useSyncExternalStore(
    subscribeIconPacks,
    getIconPacksVersion,
    getIconPacksVersion
  );
  const packs = useMemo(() => {
    void packsVersion;
    return getAllIconPacks();
  }, [packsVersion]);

  const [activeTab, setActiveTab] = useState<IconsTab>('library');
  const [hydrationError, setHydrationError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    hydrateInstalledPacks({ serverAvailable })
      .then(() => {
        if (!cancelled) {
          setHydrationError(null);
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setHydrationError(
            error instanceof Error ? error.message : 'Failed to hydrate installed icon packs.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [serverAvailable]);

  const installedOptionalCount = packs.filter((pack) => pack.id !== 'core').length;
  const activeTabIndex = activeTab === 'library' ? 0 : activeTab === 'packs' ? 1 : 2;

  return (
    <TooltipProvider>
      <div className="flex flex-col gap-2.5">
        {/* Subtle underline sub-tabs with sliding indicator, visually subordinate to Icons | Layers | AI */}
        <div
          role="tablist"
          aria-label="Icon browser modes"
          className="relative -mx-3 -mt-3 flex items-center border-b border-[var(--border-subtle)] px-2"
        >
          <span
            aria-hidden="true"
            style={{
              width: 'calc((100% - 16px) / 3)',
              transform: `translateX(${activeTabIndex * 100}%)`
            }}
            className="draftcube-tab-indicator pointer-events-none absolute bottom-0 left-2 h-[2px] px-2"
          >
            <span className="block h-full w-full rounded-full bg-[var(--accent)]" />
          </span>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'library'}
            onClick={() => setActiveTab('library')}
            className={cn(
              'relative flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-[11px] font-medium transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]',
              activeTab === 'library'
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            <Grid className="h-3.5 w-3.5 shrink-0" />
            <span>Library</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'packs'}
            onClick={() => setActiveTab('packs')}
            className={cn(
              'relative flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-[11px] font-medium transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]',
              activeTab === 'packs'
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            <Package className="h-3.5 w-3.5 shrink-0" />
            <span>Packs</span>
            {installedOptionalCount > 0 && (
              <span className="rounded bg-[var(--accent-soft)] px-1 text-[9px] font-semibold text-[var(--accent)]">
                {installedOptionalCount}
              </span>
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'online'}
            onClick={() => setActiveTab('online')}
            className={cn(
              'relative flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-[11px] font-medium transition-colors cursor-pointer',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]',
              activeTab === 'online'
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            )}
          >
            <Globe className="h-3.5 w-3.5 shrink-0" />
            <span>Online</span>
          </button>
        </div>

        <div key={activeTab} className="draftcube-tab-enter">
          {activeTab === 'library' && <LibraryTab packs={packs} />}
          {activeTab === 'packs' && (
            <PacksTab
              packs={packs}
              serverAvailable={serverAvailable}
              hydrationError={hydrationError}
            />
          )}
          {activeTab === 'online' && <OnlineSearchTab />}
        </div>
      </div>
    </TooltipProvider>
  );
};
