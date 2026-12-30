import { lazy, Suspense, type ComponentType, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, type ConnectionDef, type ConnectionStatus, type CortexModule, type ModuleBackup, type ModuleViewProps } from "@cortex/core";
import { KEY, useLibrary, useMusicState } from "./data";

/*
 * Music: browse any artist, album or song (Deezer's catalogue, through the
 * server), keep a library of artists, and send them to Lidarr to download.
 * The library mirrors Lidarr, with how much of each artist is on disk.
 * Views are lazy so Home stays light.
 */

const views = () => import("./views");
const LazySidebar = lazy(() => views().then((m) => ({ default: m.MusicSidebar })));
const LazyPage = lazy(() => views().then((m) => ({ default: m.MusicPage })));
const LazyLidarr = lazy(() => import("./connection").then((m) => ({ default: m.LidarrConnection })));

function withSuspense<P extends object>(C: ComponentType<P>, fallback: ReactNode = null) {
  return (props: P) => (
    <Suspense fallback={fallback}>
      <C {...props} />
    </Suspense>
  );
}

interface MusicBackup {
  artists?: unknown[];
}

const backup: ModuleBackup = {
  useBackup: () => {
    const q = useLibrary();
    const qc = useQueryClient();
    return {
      ready: q.isSuccess,
      summary: q.data ? `${q.data.artists.length} artists` : "",
      exportData: () => api<MusicBackup>("/music/backup"),
      importData: async (data, mode) => {
        await api("/music/backup", { method: "POST", json: { mode, data } });
        await qc.invalidateQueries({ queryKey: KEY });
      },
    };
  },
  describe: (data) => `${(data as MusicBackup)?.artists?.length ?? 0} artists`,
};

const connections: ConnectionDef[] = [
  {
    id: "music.lidarr",
    name: "Lidarr",
    category: "media",
    icon: "music",
    description: "Downloads the artists and albums you add in Music, and shows how much of each is on disk.",
    keywords: ["music", "downloads", "servarr", "arr"],
    Component: withSuspense(LazyLidarr),
    useStatus: (): ConnectionStatus | undefined => {
      const s = useMusicState().data;
      if (!s) return undefined;
      const l = s.lidarr;
      if (!l) return { connected: false };
      if (l.lastError) return { connected: true, problem: true, detail: l.lastError };
      return { connected: true, detail: l.version ? `Lidarr ${l.version}` : "Connected" };
    },
  },
];

export const musicModule: CortexModule = {
  id: "music",
  places: [
    { to: "/music/search", label: "Search" },
    { to: "/music/genres", label: "Genres" },
    { to: "/music/library", label: "Artists" },
    { to: "/music/downloads", label: "Downloads" },
  ],
  name: "Music",
  icon: "music",
  Sidebar: withSuspense<ModuleViewProps>(LazySidebar, <aside className="cx-side" />),
  Page: withSuspense<ModuleViewProps>(LazyPage, <PageFrame crumbs={["Music"]} />),
  backup,
  connections,
};
