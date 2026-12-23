import { lazy, Suspense, useEffect } from "react";
import { PageFrame, useRouter, type ModuleViewProps } from "@cortex/core";
import { Sidebar, type SidebarSection } from "@cortex/ui";
import { authClient } from "../auth";
import { useIsDemo } from "../AuthGate";
import { MODULES } from "../modules";
import { AccountSettings } from "./AccountSettings";
import { AiSettings } from "./AiSettings";
// Appearance (theme cards and previews) is its own chunk, so the main bundle stays light.
const LazyAppearance = lazy(() => import("./AppearanceSettings").then((m) => ({ default: m.AppearanceSettings })));
const AppearanceSettings = () => (
  <Suspense fallback={<PageFrame crumbs={["Settings", "Appearance"]} title="Appearance" />}>
    <LazyAppearance />
  </Suspense>
);
// Settings → API (tokens, activity, charts) is its own chunk too.
const LazyApi = lazy(() => import("./api/ApiSettings").then((m) => ({ default: m.ApiSettings })));
const ApiSettings = ({ subpath }: { subpath: string }) => (
  <Suspense fallback={<PageFrame crumbs={["Settings", "API"]} title="API" />}>
    <LazyApi subpath={subpath} />
  </Suspense>
);
import { BackupSettings } from "./BackupSettings";
import { TrashSettings } from "./TrashSettings";
import { ConnectionsSettings } from "./ConnectionsSettings";
import { ModuleSettings } from "./ModuleSettings";
import { UserSettingsPanel } from "./UsersSettings";

function Redirect({ to }: { to: string }) {
  const { navigate } = useRouter();
  useEffect(() => navigate(to, { replace: true }), [navigate, to]);
  return null;
}

function useIsAdmin(): boolean {
  const session = authClient.useSession();
  return (session.data?.user as { role?: string } | undefined)?.role === "admin";
}

/** Settings sections contributed by modules, keyed by their sub-path `/<module>/<section>`. */
const MODULE_SECTIONS = MODULES.flatMap((m) =>
  (m.settings ?? []).map((s) => ({ ...s, path: `/${m.id}/${s.id}`, moduleName: m.name })),
);

export function SettingsSidebar({ subpath }: ModuleViewProps) {
  const { navigate } = useRouter();
  const admin = useIsAdmin();
  const demo = useIsDemo();
  const sections: SidebarSection[] = [
    {
      items: [
        { id: "/", label: "Appearance", icon: "sliders" },
        { id: "/modules", label: "Apps", icon: "grid" },
        { id: "/account", label: "Account", icon: "user" },
        ...(demo
          ? []
          : [
              { id: "/ai", label: "AI", icon: "sparkle" as const },
              { id: "/connections", label: "Connections", icon: "bolt" as const },
              { id: "/api", label: "API", icon: "code" as const },
            ]),
        { id: "/backup", label: "Backup", icon: "archive" },
        { id: "/trash", label: "Trash", icon: "trash" },
        ...(admin ? [{ id: "/users", label: "Users", icon: "list" as const }] : []),
      ],
    },
  ];
  if (MODULE_SECTIONS.length) {
    sections.push({ label: "App settings", items: MODULE_SECTIONS.map((s) => ({ id: s.path, label: s.label, icon: s.icon })) });
  }
  return (
    <Sidebar
      title="Settings"
      sections={sections}
      active={subpath.startsWith("/connections") ? "/connections" : subpath.startsWith("/api") ? "/api" : subpath}
      onSelect={(id) => navigate(id === "/" ? "/settings" : `/settings${id}`)}
    />
  );
}

export function SettingsPage({ subpath }: ModuleViewProps) {
  const admin = useIsAdmin();
  const demo = useIsDemo();
  const mod = MODULE_SECTIONS.find((s) => s.path === subpath);
  if (mod) return <mod.Component />;
  if (subpath === "/connections" || subpath.startsWith("/connections/")) return <ConnectionsSettings subpath={subpath} />;
  if (subpath === "/api" || subpath.startsWith("/api/")) return demo ? <AppearanceSettings /> : <ApiSettings subpath={subpath} />;
  // Media servers used to be a Watchlist settings page.
  if (subpath === "/watchlist/media-servers") return <Redirect to="/settings/connections?category=media" />;
  switch (subpath) {
    case "/modules":
      return <ModuleSettings />;
    case "/account":
      return <AccountSettings />;
    case "/ai":
      return <AiSettings />;
    case "/backup":
      return <BackupSettings />;
    case "/trash":
      return <TrashSettings />;
    case "/users":
      return admin ? <UserSettingsPanel /> : <AppearanceSettings />;
    default:
      return <AppearanceSettings />;
  }
}
