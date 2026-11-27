import { useQueryClient } from "@tanstack/react-query";
import { api, type ModuleBackup } from "@cortex/core";
import { useStoreContext } from "./context";
import { isDatabase, isSimple, type DatabaseMap } from "./types";

interface ListsBackup {
  lists?: DatabaseMap;
  sections?: unknown[];
  items?: unknown[];
  labels?: unknown[];
}

const describe = (d: ListsBackup | undefined) => {
  const all = Object.values(d?.lists ?? {});
  const simple = all.filter(isSimple).length;
  const advanced = all.filter(isDatabase).length;
  return `${simple} simple · ${advanced} advanced lists · ${(d?.items ?? []).length} items`;
};

/**
 * Lists in Settings → Backup. Simple-list rows live only on the server, so
 * export reads /lists/backup (after saving pending edits) and import writes
 * it, then reloads. Older files kept lists under Notes (`databases`).
 */
export const listsBackup: ModuleBackup = {
  useBackup: () => {
    const store = useStoreContext();
    const qc = useQueryClient();
    const all = store.lists;
    return {
      ready: store.loaded,
      summary: `${all.filter(isSimple).length} simple · ${all.filter(isDatabase).length} advanced lists`,
      exportData: async () => {
        await store.flush();
        return api<ListsBackup>("/lists/backup");
      },
      importData: async (data, mode) => {
        await store.flush();
        await api("/lists/backup", { method: "POST", json: { data, mode } });
        await store.reload();
        await qc.invalidateQueries({ queryKey: ["lists"] });
      },
    };
  },
  fromV0: (raw) => (raw.databases ? { lists: raw.databases as DatabaseMap } : undefined),
  fromLegacy: (modules) => {
    const notes = modules.notes as { databases?: DatabaseMap } | undefined;
    return notes?.databases ? { lists: notes.databases } : undefined;
  },
  describe: (data) => describe(data as ListsBackup),
};
