import type { FallbackProps } from 'react-error-boundary';
import { Button } from '@/components/ui/primitives';

/**
 * Theme-aware error boundary fallback displayed on uncaught React render errors.
 */
export default function ErrorBoundaryFallbackUI({ error, resetErrorBoundary }: FallbackProps) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;

  return (
    <div className="flex h-screen w-screen items-center justify-center bg-[var(--surface-canvas)] p-6 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-rail)] p-6 shadow-2xl">
        <h1 className="text-base font-semibold">Something went wrong</h1>
        <p className="mt-2 text-xs text-[var(--text-secondary)]">{message}</p>

        {stack && (
          <details className="mt-3">
            <summary className="cursor-pointer text-xs text-[var(--text-muted)]">
              Technical details
            </summary>
            <pre className="mt-2 max-h-44 overflow-auto rounded-lg bg-[var(--surface-subtle)] p-2.5 text-[11px] text-[var(--text-secondary)]">
              {stack}
            </pre>
          </details>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={resetErrorBoundary}>
            Try again
          </Button>
          <Button variant="default" onClick={() => window.location.reload()}>
            Reload
          </Button>
        </div>
      </div>
    </div>
  );
}
