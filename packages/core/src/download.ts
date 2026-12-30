/** Saves text or a blob as a file. */
export function downloadFile(name: string, content: string | Blob, type = "text/plain") {
  const url = URL.createObjectURL(typeof content === "string" ? new Blob([content], { type }) : content);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** A title as a file name: letters and digits of any language, no slashes or dots at the ends. */
export function fileName(title: string, extension: string): string {
  const base = title.normalize("NFC").replace(/[^\p{L}\p{N} _-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  return `${base || "Untitled"}.${extension}`;
}
