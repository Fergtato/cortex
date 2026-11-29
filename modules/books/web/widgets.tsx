import { useRouter, type WidgetProps } from "@cortex/core";
import "./books.css";
import { useLibrary } from "./data";
import { ReadingRow } from "./views";

/* Home widget: books in progress, with the page box to update. */
export function ReadingWidget(_: WidgetProps) {
  const { navigate } = useRouter();
  const q = useLibrary();
  const reading = (q.data ?? []).filter((b) => b.status === "reading");
  if (q.isPending) return null;
  return reading.length ? (
    <ul className="bk-reading bk-reading--widget">
      {reading.map((b) => (
        <ReadingRow key={b.key} b={b} onOpen={() => navigate(`/books/w/${b.key}`)} />
      ))}
    </ul>
  ) : (
    <p className="bk-muted">Nothing on the go. Mark a book as Reading to see it here.</p>
  );
}
