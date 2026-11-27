import { useEffect, useRef, useState } from "react";
import { splitPath, useRouter, useSettings } from "@cortex/core";
import { AppRail, Button, type RailApp } from "@cortex/ui";
import { HOME_ID, orderModules } from "./modules";
import { SettingsPage, SettingsSidebar } from "./settings/SettingsPage";

const SETTINGS_ID = "settings";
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
  const { path, search, navigate, replaced } = useRouter();
  const { settings } = useSettings();
  const [sidebarOpen, setSidebarOpen] = useState(false);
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
  // Ctrl/⌘ + \ toggles the sidebar from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key === "\\") {
        e.preventDefault();
        toggleRef.current();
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
  const openApp = (id: string) => {
    const root = id === HOME_ID ? "/" : `/${id}`;
    // Clicking the app you're in goes to its start; another app resumes where you left it.
    navigate(id === activeId ? root : (last.current[id] ?? root));
  };

  const apps: RailApp[] = [
    ...enabled.map((m) => ({ id: m.id, label: m.name, icon: m.icon })),
    { id: SETTINGS_ID, label: "Settings", icon: "sliders", bottom: true },
  ];

  const isSettings = activeId === SETTINGS_ID;
  const Sidebar = isSettings ? SettingsSidebar : mod?.Sidebar;

  return (
    <div className="cx-shell" data-sidebar-open={sidebarOpen} data-sidebar-hidden={sidebarHidden}>
      <AppRail apps={apps} active={activeId} onSelect={openApp} />
      {Sidebar && <Sidebar subpath={subpath} />}
      <main className="cx-main">
        {Sidebar && (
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
    </div>
  );
}

function NotFound({ onHome }: { onHome: () => void }) {
  return (
    <div className="cx-canvas shell-empty">
      <p className="cx-label">Not found</p>
      <p>There is no app at this address, or it is switched off in Settings.</p>
      <Button variant="secondary" onClick={onHome}>
        Go home
      </Button>
    </div>
  );
}
