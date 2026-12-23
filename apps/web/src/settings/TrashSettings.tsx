import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, PageFrame, restoreFromTrash, useDialog } from "@cortex/core";
import { Button, EmptyState, Grid, Panel, Skeleton } from "@cortex/ui";
import { MODULES } from "../modules";

/* Settings → Trash: everything deleted in the last 30 days, to restore or delete for good. */

interface TrashItem {
  id: string;
  module: string;
  kind: string;
  title: string;
  deletedAt: string;
}

const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
};

export function TrashSettings() {
  const qc = useQueryClient();
  const dialog = useDialog();
  const q = useQuery({ queryKey: ["trash"], queryFn: () => api<{ items: TrashItem[]; days: number }>("/trash") });
  const items = q.data?.items ?? [];
  const names = new Map(MODULES.map((m) => [m.id, m.name]));
  const refresh = () => qc.invalidateQueries();

  return (
    <PageFrame
      crumbs={["Settings", "Trash"]}
      title="Trash"
      subtitle={`Deleted things stay here for ${q.data?.days ?? 30} days, then go for good.`}
      actions={
        items.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            icon="trash"
            onClick={async () => {
              if (!(await dialog.confirm(`Delete all ${items.length} item${items.length === 1 ? "" : "s"} in the trash for good?`, { confirmLabel: "Empty trash", danger: true }))) return;
              await api("/trash", { method: "DELETE" });
              void refresh();
            }}
          >
            Empty trash
          </Button>
        )
      }
    >
      <Grid>
        <Panel span={12} label="Deleted" meta={q.isPending ? "Loading…" : `${items.length}`}>
          {q.isPending ? (
            <div className="trash-list" aria-busy>
              {[0, 1, 2].map((i) => (
                <div key={i} className="trash-row">
                  <span className="trash-row__text">
                    <Skeleton width="40%" height={14} />
                    <Skeleton width="24%" height={12} />
                  </span>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <EmptyState icon="trash" title="The trash is empty" compact>
              Deleted notes, lists, events and more wait here so you can bring them back.
            </EmptyState>
          ) : (
            <ul className="trash-list">
              {items.map((t) => (
                <li key={t.id} className="trash-row">
                  <span className="trash-row__text">
                    <strong>{t.title || "Untitled"}</strong>
                    <span className="settings-muted">
                      {names.get(t.module) ?? t.module} · {t.kind} · {ago(t.deletedAt)}
                    </span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="undo"
                    onClick={async () => {
                      await restoreFromTrash(t.id);
                      void refresh();
                    }}
                  >
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="x"
                    aria-label={`Delete ${t.title} for good`}
                    title="Delete for good"
                    onClick={async () => {
                      await api(`/trash/${t.id}`, { method: "DELETE" });
                      void refresh();
                    }}
                  />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </Grid>
    </PageFrame>
  );
}
