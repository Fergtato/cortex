import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, ICON_NAMES } from "@cortex/icons";

/*
 * The icon chooser for icon items: the whole shared icon catalogue
 * (Lucide + lab), filtered as you type. Its own lazy chunk, because the
 * catalogue is large.
 */

const SHOWN = 240;
const STARTERS = ["star", "heart", "lightbulb", "flag", "check", "x", "circle-alert", "circle-help", "user", "users", "home", "building-2", "mail", "phone", "calendar", "clock", "map-pin", "globe", "cloud", "database", "server", "laptop", "smartphone", "lock", "key", "shield", "settings", "search", "file", "folder", "image", "camera", "music", "film", "book-open", "pencil", "trash-2", "rocket", "target", "trophy", "zap", "flame", "leaf", "sun", "moon", "coffee", "shopping-cart", "credit-card", "dollar-sign", "chart-bar", "chart-line", "trending-up", "message-circle", "bell", "thumbs-up", "smile", "arrow-right", "arrow-up", "refresh-cw", "link", "puzzle", "package", "truck", "plane", "car", "bike", "dumbbell", "utensils", "gift", "graduation-cap", "briefcase"];

export function IconChooser({ onPick, onClose }: { onPick: (name: string) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const names = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/\s+/g, "-");
    if (!t) return STARTERS.filter((n) => ICON_NAMES.includes(n));
    const starts = ICON_NAMES.filter((n) => n.startsWith(t));
    const has = ICON_NAMES.filter((n) => !n.startsWith(t) && n.includes(t));
    return [...starts, ...has].slice(0, SHOWN);
  }, [q]);

  useEffect(() => {
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && onClose();
    window.addEventListener("pointerdown", away, true);
    return () => window.removeEventListener("pointerdown", away, true);
  }, [onClose]);

  return (
    <div ref={ref} className="cv-icons" data-ui role="dialog" aria-label="Choose an icon" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <input
        className="cv-icons__search"
        placeholder={`Search ${ICON_NAMES.length} icons`}
        value={q}
        autoFocus
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && names[0]) onPick(names[0]);
        }}
      />
      <div className="cv-icons__grid">
        {names.map((n) => (
          <button key={n} type="button" className="cv-icons__btn" title={n} aria-label={n} onClick={() => onPick(n)}>
            <Icon name={n} size={20} />
          </button>
        ))}
        {!names.length && <p className="cv-muted cv-small cv-icons__none">No icons match.</p>}
      </div>
    </div>
  );
}
