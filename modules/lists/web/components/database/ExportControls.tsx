import { useEffect, useRef, useState } from "react";
import type { Database } from "../../types";
import { exportToCSV, exportToJSON, exportToMarkdown } from "../../lib/exportDB";
import { downloadFile as download } from "../../lib/download";

interface Props {
  db: Database;
}

type Format = "json" | "csv" | "md";

function sanitizeFileName(name: string): string {
  return (name || "database").replace(/[^\w.-]+/g, "_").slice(0, 80) || "database";
}


const FORMAT_LABEL: Record<Format, string> = {
  json: "json",
  csv: "csv",
  md: "md",
};

/** Downloads the list as a file. */
export function exportDatabase(db: Database, fmt: Format) {
  const base = sanitizeFileName(db.name);
  if (fmt === "json") download(`${base}.json`, exportToJSON(db), "application/json");
  else if (fmt === "csv") download(`${base}.csv`, exportToCSV(db), "text/csv");
  else download(`${base}.md`, exportToMarkdown(db), "text/markdown");
}

export function ExportControls({ db }: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function doExport(fmt: Format) {
    exportDatabase(db, fmt);
    setOpen(false);
  }

  return (
    <div className="export-wrap" ref={wrapRef}>
      <button
        className="export-btn"
        title="Export list"
        onClick={() => setOpen((v) => !v)}
      >
        Export ▾
      </button>
      {open && (
        <div className="export-menu" role="menu">
          {(Object.keys(FORMAT_LABEL) as Format[]).map((fmt) => (
            <button
              key={fmt}
              className="export-item"
              role="menuitem"
              onClick={() => doExport(fmt)}
            >
              {FORMAT_LABEL[fmt]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
