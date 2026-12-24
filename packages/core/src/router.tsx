import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

interface RouterApi {
  path: string;
  /** The query string, including "?" (or ""). */
  search: string;
  navigate: (to: string, opts?: { replace?: boolean }) => void;
  /** True when the current address replaced the previous one (a redirect), not pushed or popped. */
  replaced: boolean;
  /** True when going back stays inside Cortex (an earlier entry this visit pushed). */
  canGoBack: boolean;
  /** The address going back would show, when this entry was pushed by Cortex. */
  backPath: string | null;
}

/** The address this entry was pushed from, kept in `history.state`. */
const fromOf = (state: unknown): string | null => {
  const f = (state as { cortexFrom?: unknown } | null)?.cortexFrom;
  return typeof f === "string" ? f : null;
};

/** This entry's position in Cortex's own history, kept in `history.state`. */
const indexOf = (state: unknown): number => {
  const i = (state as { cortexIdx?: unknown } | null)?.cortexIdx;
  return typeof i === "number" ? i : 0;
};

const RouterContext = createContext<RouterApi | null>(null);

/** Minimal History API router: the shell only needs "current path" and "go to". */
export function RouterProvider({ children }: { children: ReactNode }) {
  const [path, setPath] = useState(() => window.location.pathname);
  const [search, setSearch] = useState(() => window.location.search);
  const [replaced, setReplaced] = useState(false);
  const [idx, setIdx] = useState(() => indexOf(window.history.state));
  const [from, setFrom] = useState(() => fromOf(window.history.state));

  useEffect(() => {
    // The first entry of a visit gets an index, so a reload keeps its place.
    if ((window.history.state as { cortexIdx?: unknown } | null)?.cortexIdx === undefined) {
      window.history.replaceState({ ...(window.history.state ?? {}), cortexIdx: 0 }, "");
    }
    const onPop = (e: PopStateEvent) => {
      setPath(window.location.pathname);
      setSearch(window.location.search);
      setReplaced(false);
      setIdx(indexOf(e.state));
      setFrom(fromOf(e.state));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((to: string, opts?: { replace?: boolean }) => {
    if (to === window.location.pathname + window.location.search) return;
    const cur = indexOf(window.history.state);
    const next = opts?.replace ? cur : cur + 1;
    // A replace keeps the entry's other state (Bookmarks marks its detail view).
    if (opts?.replace) window.history.replaceState({ ...(window.history.state ?? {}), cortexIdx: next }, "", to);
    else window.history.pushState({ cortexIdx: next, cortexFrom: window.location.pathname + window.location.search }, "", to);
    setIdx(next);
    setFrom(fromOf(window.history.state));
    setPath(window.location.pathname);
    setSearch(window.location.search);
    setReplaced(!!opts?.replace);
  }, []);

  return <RouterContext.Provider value={{ path, search, navigate, replaced, canGoBack: idx > 0, backPath: idx > 0 ? from : null }}>{children}</RouterContext.Provider>;
}

export function useRouter(): RouterApi {
  const ctx = useContext(RouterContext);
  if (!ctx) throw new Error("useRouter must be used within <RouterProvider>");
  return ctx;
}

/** Splits `/finance/accounts/1` into `{ moduleId: "finance", subpath: "/accounts/1" }`. */
export function splitPath(path: string): { moduleId: string; subpath: string } {
  const m = /^\/([^/]+)(\/.*)?$/.exec(path);
  if (!m) return { moduleId: "", subpath: "/" };
  return { moduleId: decodeURIComponent(m[1]), subpath: m[2] || "/" };
}
