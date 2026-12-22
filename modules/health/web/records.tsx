import { useEffect, useRef, useState } from "react";
import { PageFrame, storedSrc, uploadFile, useDialog, useRouter } from "@cortex/core";
import { Badge, Button, Icon, Input, type IconName } from "@cortex/ui";
import { RECORD_KINDS, type Attachment, type HealthRecord, type RecordKind } from "../shared/types";
import { Chip, dayLabel, Empty, Field, Modal, SectionHead, Select } from "./components";
import { BASE, today, useRecords, useWrite } from "./data";

/*
 * Medical records: conditions, allergies, vaccinations, procedures, test
 * results and notes, with dates and attached files (uploads, served
 * same-origin). Current allergies and conditions sit at the top as key
 * information.
 */

const KIND_ICON: Record<RecordKind, IconName> = { condition: "pulse", allergy: "flag", vaccination: "check-square", procedure: "stethoscope", test: "list", note: "note" };
const kindLabel = (k: string) => RECORD_KINDS.find((x) => x.id === k)?.label ?? "Record";
const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function RecordsPage() {
  const { search, navigate } = useRouter();
  const q = useRecords();
  const [editing, setEditing] = useState<HealthRecord | { kind: RecordKind } | null>(null);
  const kind = new URLSearchParams(search).get("kind") ?? "";
  const t = today();
  const all = q.data ?? [];
  const list = kind ? all.filter((r) => r.kind === kind) : all;
  const key = all.filter((r) => (r.kind === "allergy" || r.kind === "condition") && r.status !== "resolved");

  const open = new URLSearchParams(search).get("open");
  useEffect(() => {
    if (!open || !q.data) return;
    const r = q.data.find((x) => x.id === open);
    if (r) setEditing(r);
    navigate(`${BASE}/records${kind ? `?kind=${kind}` : ""}`, { replace: true });
  }, [open, q.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const years: { year: string; items: HealthRecord[] }[] = [];
  for (const r of list) {
    const y = r.date ? r.date.slice(0, 4) : "Undated";
    let g = years.find((x) => x.year === y);
    if (!g) years.push((g = { year: y, items: [] }));
    g.items.push(r);
  }
  years.sort((a, b) => (a.year === "Undated" ? 1 : b.year === "Undated" ? -1 : b.year.localeCompare(a.year)));

  return (
    <PageFrame
      crumbs={["Health", "Records"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing({ kind: (kind as RecordKind) || "note" })}>
          New record
        </Button>
      }
    >
      <div className="hl-root hl-narrow">
        {q.isSuccess && !all.length ? (
          <Empty icon="note" title="No records yet" action={<Button variant="primary" icon="plus" onClick={() => setEditing({ kind: "allergy" })}>New record</Button>}>
            Keep your medical history in one place: conditions, allergies, vaccinations, procedures and test results, with letters and results attached.
          </Empty>
        ) : (
          <>
            {key.length > 0 && (
              <section className="hl-keyinfo">
                <span className="cx-label">Key information</span>
                <ul>
                  {key.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => setEditing(r)}>
                        <Badge tone={r.kind === "allergy" ? "negative" : "info"}>{kindLabel(r.kind)}</Badge>
                        <span>{r.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <div className="hl-chips">
              <Chip on={!kind} onClick={() => navigate(`${BASE}/records`, { replace: true })} count={all.length}>
                All
              </Chip>
              {RECORD_KINDS.map((k) => {
                const n = all.filter((r) => r.kind === k.id).length;
                return n ? (
                  <Chip key={k.id} on={kind === k.id} count={n} onClick={() => navigate(`${BASE}/records${kind === k.id ? "" : `?kind=${k.id}`}`, { replace: true })}>
                    {k.plural}
                  </Chip>
                ) : null;
              })}
            </div>
            {years.map((g) => (
              <section key={g.year} className="hl-recyear">
                <SectionHead title={g.year} />
                <ul className="hl-records">
                  {g.items.map((r) => (
                    <li key={r.id}>
                      <button type="button" className="hl-record" onClick={() => setEditing(r)}>
                        <span className={`hl-record__icon hl-record__icon--${r.kind}`} aria-hidden>
                          <Icon name={KIND_ICON[r.kind]} size={15} />
                        </span>
                        <span className="hl-record__text">
                          <strong>{r.title}</strong>
                          <span className="hl-muted">
                            {[kindLabel(r.kind), r.date ? dayLabel(r.date, t, { weekday: false }) : "", r.notes ? r.notes.split("\n")[0].slice(0, 90) : ""].filter(Boolean).join(" · ")}
                          </span>
                        </span>
                        {r.status === "resolved" && <Badge>Resolved</Badge>}
                        {r.files.length > 0 && (
                          <span className="hl-record__files" title={`${r.files.length} attached`}>
                            <Icon name="link" size={12} />
                            {r.files.length}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
      {editing && <RecordDialog record={"id" in editing ? editing : undefined} kind={editing.kind} onClose={() => setEditing(null)} />}
    </PageFrame>
  );
}

function RecordDialog({ record, kind: initialKind, onClose }: { record?: HealthRecord; kind: RecordKind; onClose: () => void }) {
  const write = useWrite();
  const dialog = useDialog();
  const [kind, setKind] = useState<RecordKind>(record?.kind ?? initialKind);
  const [title, setTitle] = useState(record?.title ?? "");
  const [date, setDate] = useState(record?.date ?? "");
  const [status, setStatus] = useState<HealthRecord["status"]>(record?.status ?? null);
  const [notes, setNotes] = useState(record?.notes ?? "");
  const [files, setFiles] = useState<Attachment[]>(record?.files ?? []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const hasStatus = kind === "condition" || kind === "allergy";
  const save = async () => {
    if (!title.trim()) return setError("Give it a title.");
    const body = { kind, title: title.trim(), date: date || null, status: hasStatus ? (status ?? "active") : null, notes, files };
    try {
      if (record) await write.run("PATCH", `/records/${record.id}`, body, ["records"]);
      else await write.run("POST", "/records", body, ["records"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const remove = async () => {
    if (!record || !(await dialog.confirm(`Delete “${record.title}”?`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/records/${record.id}`, undefined, ["records"]);
    onClose();
  };
  const attach = async (list: FileList | null) => {
    if (!list?.length) return;
    setUploading(true);
    setError("");
    try {
      const added: Attachment[] = [];
      for (const f of Array.from(list)) added.push({ ref: await uploadFile(f, f.name), name: f.name.slice(0, 255) || "file", type: f.type || "application/octet-stream", size: f.size });
      setFiles((x) => [...x, ...added]);
    } catch (e) {
      setError(e instanceof Error ? `Upload failed: ${e.message}` : "Upload failed.");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <Modal
      title={record ? kindLabel(record.kind) : "New record"}
      onClose={onClose}
      actions={
        <>
          {record && (
            <Button variant="ghost" icon="trash" className="hl-modal__left" onClick={remove}>
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={write.busy || uploading} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="hl-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="hl-chips" role="group" aria-label="Kind">
          {RECORD_KINDS.map((k) => (
            <button key={k.id} type="button" className={`hl-chip${kind === k.id ? " is-on" : ""}`} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
              {k.label}
            </button>
          ))}
        </div>
        <Input label="Title" autoFocus={!record} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "allergy" ? "Penicillin" : kind === "vaccination" ? "Tetanus booster" : kind === "test" ? "Blood test" : ""} maxLength={300} />
        <div className="hl-form__grid">
          <Field label="Date">
            <input type="date" className="hl-in" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {hasStatus && (
            <Field label="Status">
              <Select label="Status" value={status ?? "active"} onChange={(v) => setStatus(v as HealthRecord["status"])} options={[{ value: "active", label: "Current" }, { value: "resolved", label: "Resolved" }]} />
            </Field>
          )}
        </div>
        <Field label="Notes">
          <textarea className="hl-in hl-ta" rows={5} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Details, results, reactions, who treated you" />
        </Field>
        <div className="hl-files">
          <span className="cx-label">Files</span>
          {files.length > 0 && (
            <ul>
              {files.map((f, i) => (
                <li key={f.ref}>
                  <Icon name={f.type.startsWith("image/") ? "image" : "note"} size={14} />
                  <a href={storedSrc(f.ref)} target="_blank" rel="noreferrer" className="hl-link">
                    {f.name}
                  </a>
                  <span className="hl-muted hl-small">{sizeText(f.size)}</span>
                  <Button size="sm" variant="ghost" icon="x" aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((_, j) => j !== i))} />
                </li>
              ))}
            </ul>
          )}
          <input ref={input} type="file" multiple hidden onChange={(e) => void attach(e.target.files)} />
          <Button size="sm" variant="ghost" icon="plus" disabled={uploading} onClick={() => input.current?.click()}>
            {uploading ? "Uploading…" : "Attach files"}
          </Button>
        </div>
        {error && (
          <p className="hl-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
