import { useRef, useState } from "react";
import { Icon } from "@cortex/ui";
import { Popover } from "../Popover";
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

const FORMAT_NAME: Record<Format, string> = { json: "JSON", csv: "CSV", md: "Markdown" };

export function ExportControls({ db }: Props) {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="export-wrap">
      <button ref={btnRef} type="button" className="export-btn" title="Export list" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Export
        <Icon name="chevron-down" size={13} />
      </button>
      {open && (
        <Popover anchor={btnRef} onClose={() => setOpen(false)} placement="bottom-end" className="ls-menu" role="menu" aria-label="Export list">
          {(Object.keys(FORMAT_LABEL) as Format[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              className="ls-menu__item"
              role="menuitem"
              onClick={() => {
                exportDatabase(db, fmt);
                setOpen(false);
              }}
            >
              {FORMAT_NAME[fmt]}
            </button>
          ))}
        </Popover>
      )}
    </div>
  );
}
