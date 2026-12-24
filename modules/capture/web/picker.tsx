import { useCallback, useRef, useState } from "react";
import { Icon, Input, usePhone } from "@cortex/ui";
import type { PickOption } from "./destinations";

/* A choice inside the capture sheet (pages, projects), with Find for long lists. */

export interface PickState {
  title: string;
  options: PickOption[];
  resolve: (v: string | null) => void;
}

/** A `pick` for `useDestinations` that shows its question as `picking` until `answer` (null = back). */
export function usePickState() {
  const [picking, setPicking] = useState<PickState | null>(null);
  const cur = useRef<PickState | null>(null);
  const pick = useCallback(
    (title: string, options: PickOption[]) =>
      new Promise<string | null>((resolve) => {
        cur.current = { title, options, resolve };
        setPicking(cur.current);
      }),
    [],
  );
  const answer = useCallback((v: string | null) => {
    const p = cur.current;
    cur.current = null;
    setPicking(null);
    p?.resolve(v);
  }, []);
  return { picking, pick, answer };
}

export function Picker({ state, onPick }: { state: PickState; onPick: (v: string) => void }) {
  const [q, setQ] = useState("");
  // On phones the keyboard would cover the list: only desktop focuses Find.
  const phone = usePhone();
  const shown = q.trim() ? state.options.filter((o) => o.label.toLowerCase().includes(q.trim().toLowerCase())) : state.options;
  return (
    <div className="cp-pick">
      {state.options.length > 7 && <Input icon="search" placeholder="Find" value={q} autoFocus={!phone} onChange={(e) => setQ(e.target.value)} aria-label="Find" />}
      <ul className="cp-pick__list">
        {shown.map((o) => (
          <li key={o.value}>
            <button type="button" className="cp-pick__item" onClick={() => onPick(o.value)}>
              {o.icon && <Icon name={o.icon} size={16} />}
              <span className="cp-pick__label">{o.label}</span>
              {o.hint && <span className="cp-pick__hint">{o.hint}</span>}
            </button>
          </li>
        ))}
        {!shown.length && <li className="cp-pick__none">{state.options.length ? "Nothing matches" : "Nothing here yet"}</li>}
      </ul>
    </div>
  );
}
