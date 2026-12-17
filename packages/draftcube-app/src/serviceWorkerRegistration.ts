/**
 * Unregisters any previously installed legacy service workers and clears stale
 * browser Cache Storage entries (such as the old cache-first `draftcube-v1` cache).
 */
export function unregister(): void {
  if (typeof window === 'undefined') {
    return;
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => Promise.all(registrations.map((reg) => reg.unregister())))
      .catch(() => undefined);
  }

  if ('caches' in window) {
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith('draftcube')).map((key) => caches.delete(key))
        )
      )
      .catch(() => undefined);
  }
}
