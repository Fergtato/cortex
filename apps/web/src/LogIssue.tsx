import { useState } from "react";
import { useAction, useModulePrefs, useShared, type LogIssueInput, type LogIssueResult, type SimpleListSummary } from "@cortex/core";
import { Button, Modal, Segmented } from "hexium";

/** Where someone is: the page's name comes from its breadcrumbs. Read before the sheet opens over it. */
export interface IssuePlace {
  app: string;
  page: string;
  url: string;
}

export function currentPlace(app: string): IssuePlace {
  // The last crumb is the page itself; the ones before it say where it is.
  const last = document.querySelector(".cx-main .cx-top .cx-crumbs")?.lastElementChild ?? null;
  const page = (last?.textContent ?? "").replace(/\s+/g, " ").trim();
  return { app, page: page || app, url: location.href };
}

/**
 * Admins note something to fix, from wherever they are. It goes on one of
 * their own lists (`lists.logIssue`), in a section for the app.
 */
export function LogIssue({ place, onClose }: { place: IssuePlace; onClose: () => void }) {
  const log = useAction<LogIssueInput, LogIssueResult>("lists.logIssue");
  const lists = useShared<SimpleListSummary[]>("lists.simple");
  const { prefs, setPrefs } = useModulePrefs<{ issueList: string }>("lists", { issueList: "" });
  const [kind, setKind] = useState<LogIssueInput["kind"]>("Fix");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: LogIssueResult }>({});
  const fresh = lists?.find((l) => l.name === "Cortex fixes");
  const listId = lists?.some((l) => l.id === prefs.issueList) ? prefs.issueList : (fresh?.id ?? "");

  const save = async () => {
    if (!title.trim() || !log || state.busy) return;
    setState({ busy: true });
    try {
      const done = await log({ ...place, kind, title, details, listId: listId || undefined });
      if (prefs.issueList !== done.listId) setPrefs({ issueList: done.listId });
      setState({ done });
    } catch (e) {
      setState({ error: (e instanceof Error && e.message) || "That didn't save. Try again." });
    }
  };

  if (state.done)
    return (
      <Modal open onClose={onClose} title="Logged" size="sm">
        <div className="issue">
          <p>
            Added to {state.done.listName}, under {place.app}.
          </p>
          <div className="issue__foot">
            <Button variant="ghost" onClick={() => (onClose(), state.done!.open())}>
              Open the list
            </Button>
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal open onClose={onClose} title="Log an issue" size="sm">
      <form
        className="issue"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Segmented size="sm" aria-label="Kind" value={kind} onChange={(v) => setKind(v as LogIssueInput["kind"])} options={[{ value: "Fix", label: "Fix" }, { value: "Idea", label: "Idea" }]} />
        <input className="cx-input" data-autofocus aria-label="What's wrong" placeholder={kind === "Fix" ? "What's wrong?" : "What would you change?"} maxLength={500} value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea className="cx-textarea" aria-label="Details" placeholder="Details (optional)" rows={4} value={details} onChange={(e) => setDetails(e.target.value)} />
        <p className="settings-muted issue__where">{place.page === place.app ? place.app : `${place.app}: ${place.page}`}</p>
        <label className="issue__list">
          <span>List</span>
          <select className="cx-select" value={listId} onChange={(e) => setPrefs({ issueList: e.target.value })}>
            {!fresh && <option value="">New list: Cortex fixes</option>}
            {lists?.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        {state.error && (
          <p className="settings-error" role="alert">
            {state.error}
          </p>
        )}
        <div className="issue__foot">
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!title.trim() || state.busy}>
            {state.busy ? "Saving…" : "Log it"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
