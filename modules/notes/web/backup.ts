import type { ModuleBackup } from "@cortex/core";
import { useStoreContext } from "./context";
import type { FolderMap, PageMap } from "./types";

interface NotesBackup {
  pages: PageMap;
  folders?: FolderMap;
}

const count = (d: Partial<NotesBackup> | undefined) => Object.keys(d?.pages ?? {}).length;

/** Notes in Settings → Backup: pages. (Older files' `databases` are read by Lists.) */
export const notesBackup: ModuleBackup = {
  useBackup: () => {
    const store = useStoreContext();
    return {
      ready: store.loaded,
      summary: `${count(store.snapshot())} pages`,
      exportData: () => store.snapshot(),
      importData: (data, mode) => {
        const d = data as Partial<NotesBackup>;
        const cur = store.snapshot();
        store.replaceAll(
          mode === "replace"
            ? { pages: d.pages ?? {}, folders: d.folders ?? {} }
            : { pages: { ...cur.pages, ...d.pages }, folders: { ...cur.folders, ...d.folders } },
        );
      },
    };
  },
  fromV0: (raw) => (raw.pages ? { pages: raw.pages as PageMap } : undefined),
  describe: (data) => `${count(data as Partial<NotesBackup>)} pages`,
};
