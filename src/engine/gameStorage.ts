// Platform sessions must not pick up a remembered standalone account, or replace its save.
export function hasPlatformTicket(url: URL) {
  return url.searchParams.has('ly_ticket') || new URLSearchParams(url.hash.slice(1)).has('ly_ticket');
}

type StorageAccess = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function createGameStorage(access: () => StorageAccess): StorageAccess {
  // Some embedded browsers deny even the sessionStorage getter.
  const fallback = new Map<string, string | null>();
  return {
    getItem(key) {
      if (fallback.has(key)) return fallback.get(key) ?? null;
      try { return access().getItem(key); } catch { return null; }
    },
    setItem(key, value) {
      try { access().setItem(key, value); fallback.delete(key); }
      catch { fallback.set(key, value); }
    },
    removeItem(key) {
      try { access().removeItem(key); fallback.delete(key); }
      catch { fallback.set(key, null); }
    },
  };
}

// Select once, before history.replaceState removes the one-use ticket.
const isolated = typeof window !== 'undefined' && (window !== window.top || /^\/game\/?$/.test(window.location.pathname) ||
  hasPlatformTicket(new URL(window.location.href)));
export const gameStorage = createGameStorage(() => isolated ? sessionStorage : localStorage);
