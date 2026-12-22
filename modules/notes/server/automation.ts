import { forUser, newId, type AutomationActionDef } from "@cortex/core/server";

/*
 * Notes in Flows: "create a page". A new page row only (never an edit of an
 * existing page, which an open editor would save over); a Notes tab that is
 * already open shows it after a reload.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Plain text → paragraphs (blank lines split them, single newlines become breaks). */
export const toHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`)
    .join("");

export const notesActions: AutomationActionDef[] = [
  {
    id: "notes.create_page",
    label: "Create note page",
    phrase: "create a note page",
    params: [
      { key: "title", label: "Title", type: "text", required: true, placeholder: "Notes for {{trigger.title}}" },
      { key: "content", label: "Text", type: "longtext" },
      {
        key: "parentId",
        label: "Inside page",
        type: "select",
        hint: "Leave empty for a top-level page.",
        choices: async (ctx, userId) => {
          const rows = (await forUser(ctx.db, userId).selectFrom("notes_pages").select(["id", "data"]).execute()) as { id: string; data: string }[];
          const out: { value: string; label: string }[] = [];
          for (const r of rows) {
            try {
              const p = JSON.parse(r.data) as { title?: string; parentId?: string | null; template?: boolean };
              if (!p.parentId && !p.template) out.push({ value: r.id, label: (p.title ?? "").trim() || "Untitled" });
            } catch {
              /* skip a broken row */
            }
          }
          return out.sort((a, b) => a.label.localeCompare(b.label));
        },
      },
    ],
    outputs: [
      { key: "id", label: "Page id", type: "text" },
      { key: "title", label: "Title", type: "text" },
      { key: "url", label: "Link", type: "text" },
    ],
    async run(ctx, userId, input) {
      const title = String(input.title ?? "").trim().slice(0, 300);
      if (!title) throw new Error("The page needs a title.");
      const u = forUser(ctx.db, userId);
      const parentId = input.parentId ? String(input.parentId) : null;
      const siblings = (await u.selectFrom("notes_pages").select(["id", "data"]).execute()) as { id: string; data: string }[];
      if (parentId && !siblings.some((s) => s.id === parentId)) throw new Error("That page doesn't exist.");
      let maxOrder = 0;
      for (const s of siblings) {
        try {
          const p = JSON.parse(s.data) as { parentId?: string | null; order?: number };
          if ((p.parentId ?? null) === parentId && typeof p.order === "number") maxOrder = Math.max(maxOrder, p.order);
        } catch {
          /* ignore */
        }
      }
      const id = newId();
      const t = Date.now();
      const page = { id, title, content: toHtml(String(input.content ?? "").slice(0, 200_000)), parentId, folderId: null, favourite: false, template: false, order: maxOrder + 1, createdAt: t, updatedAt: t };
      await u.insertInto("notes_pages", { id, data: JSON.stringify(page), updated_at: new Date(t).toISOString() }).execute();
      return { id, title, url: `/notes/id/${id}` };
    },
  },
];
