import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { openCapture, setTimeFormat, splitPath, useRouter, useSettings } from "@cortex/core";
import { LogoMark } from "@cortex/ui";
import { AppRail, attachSwipeBack, Button, EmptyState, isLayerOpen, setDateOrder, usePhone, type RailApp } from "hexium";
import { AppDrawer } from "./phone/AppDrawer";
import { barSlots } from "./phone/apps";
import { FloatingBar } from "./phone/FloatingBar";
import { HOME_ID, orderModules, useBadges } from "./modules";
import { SettingsPage, SettingsSidebar } from "./settings/SettingsPage";
import { UndoToast } from "./UndoToast";
import { currentPlace, LogIssue, type IssuePlace } from "./LogIssue";
import { authClient } from "./auth";
import { useIsDemo } from "./AuthGate";

const SETTINGS_ID = "settings";
const SEARCH_ID = "search";
const NEW_CAPTURE_ID = "new-capture";
const LOG_ISSUE_ID = "log-issue";
const loadSearch = () => import("./search/SearchPalette");
const SearchPalette = lazy(loadSearch);
const LAST_KEY = "cortex.lastPaths";
const HIDDEN_KEY = "cortex.sidebarHidden";
const WIDE = "(min-width: 1024px)";

function readHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
}

function readLast(): Record<string, string> {
  try {
    const saved: Record<string, string> = JSON.parse(sessionStorage.getItem(LAST_KEY) ?? "{}") ?? {};
    // Lists used to live at /notes/database/…; that address now leaves Notes.
    if (saved.notes?.startsWith("/notes/database")) delete saved.notes;
    return saved;
  } catch {
    return {};
  }
}

/**
 * The frame every module renders inside: app rail, the active module's
 * sidebar, and its page. `/` is Home; `/<module>/…` is that module;
 * `/settings/…` is the built-in settings app.
 */
export function Shell() {
  const { path, search, navigate, replaced, canGoBack } = useRouter();
  const canGoBackRef = useRef(canGoBack);
  canGoBackRef.current = canGoBack;
  const mainRef = useRef<HTMLElement>(null);
  const { settings } = useSettings();
  setTimeFormat(settings.timeFormat);
  setDateOrder(settings.dateOrder);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const phone = usePhone();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Wide screens can hide the sidebar for good (remembered per device); narrow
  // screens always start hidden and open it as an overlay.
  const [sidebarHidden, setSidebarHidden] = useState(readHidden);
  const toggleSidebar = () => {
    if (!window.matchMedia(WIDE).matches) return setSidebarOpen((o) => !o);
    setSidebarHidden((h) => {
      try {
        localStorage.setItem(HIDDEN_KEY, h ? "0" : "1");
      } catch {
        /* storage unavailable: it still toggles for this visit */
      }
      return !h;
    });
  };
  const toggleRef = useRef(toggleSidebar);
  toggleRef.current = toggleSidebar;
  const [searching, setSearching] = useState(false);
  const searchingRef = useRef(false);
  searchingRef.current = searching;
  // Letters typed between opening search and its box taking focus go into the
  // box, not to the page (where they'd fire shortcuts like Calendar's M).
  // Buffering starts when search is opened and stops when the box takes the
  // text (`takeTyped`), so it never outlives the box mounting.
  const typedEarly = useRef<string | null>(null);
  const openSearch = () => {
    typedEarly.current = "";
    setSearching(true);
  };
  const closeSearch = () => {
    typedEarly.current = null;
    setSearching(false);
  };
  useEffect(() => {
    const grab = (e: KeyboardEvent) => {
      if (typedEarly.current === null || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.length === 1) typedEarly.current += e.key;
      else if (e.key === "Backspace") typedEarly.current = typedEarly.current.slice(0, -1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", grab, true);
    return () => window.removeEventListener("keydown", grab, true);
  }, []);
  const takeTyped = () => {
    const t = typedEarly.current ?? "";
    typedEarly.current = null;
    return t;
  };
  // Fetch the (small) search chunk once the app has settled, so Ctrl+K opens
  // at once and the first letters typed land in the search box, not the page.
  useEffect(() => {
    const t = setTimeout(() => void loadSearch().catch(() => undefined), 4000);
    return () => clearTimeout(t);
  }, []);
  // Ctrl/⌘ + \ toggles the sidebar and Ctrl/⌘ + K opens search, from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "\\") {
        e.preventDefault();
        toggleRef.current();
      } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (searchingRef.current) closeSearch();
        else openSearch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const enabled = orderModules(settings.appOrder).filter((m) => !m.hidden && (m.id === HOME_ID || !settings.disabledModules.includes(m.id)));
  const { moduleId, subpath } = splitPath(path);
  const activeId = moduleId === "" ? HOME_ID : moduleId;
  const mod = enabled.find((m) => m.id === activeId);

  // Close the narrow-screen sidebar overlay whenever the route changes.
  useEffect(() => setSidebarOpen(false), [path]);
  // Phones: swipe from the left edge to go back (not while a sheet, menu or the drawer is open).
  useEffect(() => {
    const page = mainRef.current;
    if (!phone || !page) return;
    return attachSwipeBack(page, () => canGoBackRef.current, isLayerOpen);
  }, [phone]);
  // A leftward swipe of more than 60px on the open drawer (or its scrim) closes it.
  useEffect(() => {
    if (!sidebarOpen) return;
    let x = 0;
    let y = 0;
    let tracking = false;
    const start = (e: TouchEvent) => {
      tracking = e.touches.length === 1 && !!(e.target as Element | null)?.closest?.(".cx-side, .cx-side-scrim");
      x = e.touches[0]?.clientX ?? 0;
      y = e.touches[0]?.clientY ?? 0;
    };
    const move = (e: TouchEvent) => {
      if (!tracking) return;
      const dx = (e.touches[0]?.clientX ?? x) - x;
      const dy = (e.touches[0]?.clientY ?? y) - y;
      if (dx < -60 && Math.abs(dy) < Math.abs(dx)) {
        tracking = false;
        setSidebarOpen(false);
      }
    };
    document.addEventListener("touchstart", start, { passive: true });
    document.addEventListener("touchmove", move, { passive: true });
    return () => {
      document.removeEventListener("touchstart", start);
      document.removeEventListener("touchmove", move);
    };
  }, [sidebarOpen]);

  // Each app remembers where you were, so switching apps and back returns there.
  const last = useRef<Record<string, string>>(readLast());
  const prevApp = useRef(activeId);
  useEffect(() => {
    // A redirect that left an app (Notes' old list links now open Lists):
    // that app's remembered address is gone, so it starts fresh next time.
    if (replaced && prevApp.current !== activeId) delete last.current[prevApp.current];
    prevApp.current = activeId;
    last.current[activeId] = path + search;
    try {
      sessionStorage.setItem(LAST_KEY, JSON.stringify(last.current));
    } catch {
      /* storage unavailable: memory still works for this tab */
    }
  }, [activeId, path, search, replaced]);
  const isSettings = activeId === SETTINGS_ID;
  const openApp = (id: string) => {
    if (id === SEARCH_ID) return openSearch();
    if (id === NEW_CAPTURE_ID) return openCapture();
    if (id === LOG_ISSUE_ID) return setIssue(currentPlace(isSettings ? "Settings" : (mod?.name ?? "Cortex")));
    const root = id === HOME_ID ? "/" : `/${id}`;
    // Clicking the app you're in goes to its start; another app resumes where you left it.
    navigate(id === activeId ? root : (last.current[id] ?? root));
  };

  const session = authClient.useSession();
  const canLog = (session.data?.user as { role?: string } | undefined)?.role === "admin" && enabled.some((m) => m.id === "lists");
  const [issue, setIssue] = useState<IssuePlace | null>(null);
  const badges = useBadges();
  const badge = (id: string) => (badges[id] ? badges[id] : undefined);
  const capturing = enabled.some((m) => m.id === "capture");
  const apps: RailApp[] = [
    ...enabled.map((m) => ({ id: m.id, label: m.name, icon: m.icon, badge: badge(m.id) })),
    { id: SEARCH_ID, label: "Search (Ctrl+K)", icon: "search", bottom: true },
    ...(capturing ? [{ id: NEW_CAPTURE_ID, label: "New capture (Ctrl+Shift+Space)", icon: "plus" as const, bottom: true }] : []),
    ...(canLog ? [{ id: LOG_ISSUE_ID, label: "Log an issue", icon: "flag" as const, bottom: true }] : []),
    { id: SETTINGS_ID, label: "Settings", icon: "sliders", bottom: true },
  ];

  const demo = useIsDemo();
  const Sidebar = isSettings ? SettingsSidebar : mod?.Sidebar;
  const slots = barSlots(enabled.map((m) => m.id), !!Sidebar);

  return (
    <div className="cx-shell" data-app={activeId} data-sidebar-open={sidebarOpen} data-sidebar-hidden={sidebarHidden}>
      <AppRail logo={<LogoMark />} apps={apps} active={activeId} onSelect={openApp} />
      {Sidebar && <Sidebar subpath={subpath} />}
      {Sidebar && sidebarOpen && <div className="cx-side-scrim" data-layer-open="" aria-hidden="true" onClick={() => setSidebarOpen(false)} />}
      <main ref={mainRef} className="cx-main">
        {/* Phones open the sidebar from the floating bar instead. */}
        {Sidebar && !phone && (
          <Button
            className="shell-sidebar-toggle"
            variant="ghost"
            size="sm"
            icon="sidebar"
            aria-label={sidebarHidden ? "Show sidebar" : "Hide sidebar"}
            title="Sidebar (Ctrl+\\)"
            onClick={toggleSidebar}
          />
        )}
        {isSettings ? (
          <SettingsPage subpath={subpath} />
        ) : mod ? (
          <mod.Page subpath={subpath} />
        ) : (
          <NotFound onHome={() => navigate("/")} />
        )}
      </main>
      <UndoToast />
      {demo && (
        <div className="shell-demo" role="note">
          Demo account · resets every night
        </div>
      )}
      {phone && (
        <>
          <FloatingBar
            today={slots.today}
            onToday={!!slots.today && path === slots.today}
            capture={slots.capture}
            captureCount={badges.capture ?? 0}
            onCapture={openCapture}
            sidebar={slots.sidebar}
            sidebarOpen={sidebarOpen}
            onSidebar={() => setSidebarOpen((o) => !o)}
            drawerOpen={drawerOpen}
            navigate={navigate}
            onSearch={openSearch}
            onApps={() => setDrawerOpen(true)}
          />
          <AppDrawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            apps={enabled.map((m) => ({ id: m.id, label: m.name, icon: m.icon, badge: badge(m.id) }))}
            active={activeId}
            onOpen={openApp}
            onSettings={() => openApp(SETTINGS_ID)}
            onLogIssue={canLog ? () => openApp(LOG_ISSUE_ID) : undefined}
          />
        </>
      )}
      {issue && <LogIssue place={issue} onClose={() => setIssue(null)} />}
      {searching && (
        <Suspense fallback={null}>
          <SearchPalette modules={enabled} takeTyped={takeTyped} onClose={closeSearch} />
        </Suspense>
      )}
    </div>
  );
}

function NotFound({ onHome }: { onHome: () => void }) {
  return (
    <div className="cx-canvas shell-empty">
      <EmptyState
        icon="map"
        title="Nothing here"
        actions={
          <Button variant="secondary" onClick={onHome}>
            Go home
          </Button>
        }
      >
        There is no app at this address, or it is switched off in Settings.
      </EmptyState>
    </div>
  );
}
