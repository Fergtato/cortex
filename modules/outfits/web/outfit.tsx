import { useMemo, useRef, useState } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Button, EmptyState, Icon, Input, Menu, MenuItem, MenuSeparator } from "@cortex/ui";
import { blankOutfit, SEASONS, SUGGESTED_TAGS, type Item, type OutfitData } from "../shared/types";
import { BASE, FavButton, ItemPicker, ItemTile, OutfitPicture, PhotoField, SeasonChips, TagInput } from "./components";
import { dayLabel, dayPhrase, today, useCloset, useOutfitActions } from "./data";
import { PlanDialog } from "./plan";
import { Frame, useWearNow } from "./frame";

/* ------------------------------------------------------------ builder */

/** New outfit (`id` null) or edit one. `?with=<item id>` starts a new one with that item. */
export function OutfitEditor({ id }: { id: string | null }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const { navigate, search } = useRouter();
  const existing = id ? closet.outfits.find((o) => o.id === id) : undefined;
  const start = new URLSearchParams(search).get("with");
  const [d, setD] = useState<OutfitData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Seed once the wardrobe is in (an edit needs the outfit loaded).
  const draft: OutfitData | null = d ?? (closet.loaded ? (existing ? { ...existing } : blankOutfit({ itemIds: start ? [start] : [] })) : null);
  const tagSuggestions = useMemo(() => [...new Set([...closet.tags.map(([t]) => t), ...SUGGESTED_TAGS])], [closet.tags]);

  if (!draft) return <Frame crumbs={["Outfits", "Outfits"]} />;
  if (id && !existing)
    return (
      <Frame crumbs={["Outfits", { label: "Outfits", to: `${BASE}/outfits` }]}>
        <EmptyState icon="star" title="This outfit is gone">
          It may have been deleted. Deleted outfits stay in Settings → Trash for 30 days.
        </EmptyState>
      </Frame>
    );
  const set = (patch: Partial<OutfitData>) => setD({ ...draft, ...patch });
  const picked = draft.itemIds.map((i) => closet.itemById.get(i)).filter((i): i is Item => !!i);

  const save = async () => {
    if (!draft.name.trim()) return setError("Give the outfit a name.");
    if (!draft.itemIds.length && !draft.photo) return setError("Pick at least one piece, or add a photo.");
    setBusy(true);
    setError(null);
    try {
      const o = existing ? await act.updateOutfit(existing.id, draft) : await act.createOutfit(draft);
      navigate(`${BASE}/o/${o.id}`, { replace: !existing });
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "It didn't save.");
      setBusy(false);
    }
  };

  return (
    <Frame
      crumbs={["Outfits", { label: "Outfits", to: `${BASE}/outfits` }, existing ? existing.name : "New outfit"]}
      actions={
        <div className="of-head">
          <Button size="sm" variant="ghost" onClick={() => navigate(existing ? `${BASE}/o/${existing.id}` : `${BASE}/outfits`)}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : existing ? "Save" : "Save outfit"}
          </Button>
        </div>
      }
    >
      <div className="of-builder">
        <aside className="of-builder__side">
          <div className="of-builder__preview">
            <OutfitPicture outfit={draft} items={closet.itemById} />
          </div>
          <Input label="Name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="Friday drinks" autoFocus={!existing} />
          {picked.length > 0 && (
            <div className="cx-field">
              <span className="cx-label cx-field__label">Pieces · {picked.length}</span>
              <ul className="of-strip">
                {picked.map((i) => (
                  <li key={i.id}>
                    <span className="of-strip__name">{i.name}</span>
                    <button type="button" className="of-iconbtn of-iconbtn--sm" aria-label={`Remove ${i.name}`} onClick={() => set({ itemIds: draft.itemIds.filter((x) => x !== i.id) })}>
                      <Icon name="x" size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="cx-field">
            <span className="cx-label cx-field__label">Tags</span>
            <TagInput value={draft.tags} onChange={(tags) => set({ tags })} suggestions={tagSuggestions} placeholder="smart, date, work" />
          </div>
          <div className="cx-field">
            <span className="cx-label cx-field__label">Seasons</span>
            <SeasonChips value={draft.seasons} onChange={(seasons) => set({ seasons })} />
          </div>
          <PhotoField label="Your photo" fit="cover" value={draft.photo} onChange={(photo) => set({ photo })} hint="Without one, the outfit shows its pieces." />
          <label className="cx-field">
            <span className="cx-label cx-field__label">Notes</span>
            <textarea className="cx-textarea" rows={3} value={draft.notes} onChange={(e) => set({ notes: e.target.value })} />
          </label>
          {error && <p className="of-error" role="alert">{error}</p>}
        </aside>
        <section className="of-builder__pick" aria-label="Pick pieces">
          <ItemPicker items={closet.items} selected={draft.itemIds} onChange={(itemIds) => set({ itemIds })} />
        </section>
      </div>
    </Frame>
  );
}

/* ------------------------------------------------------------ page */

export function OutfitPage({ id }: { id: string }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const dialog = useDialog();
  const wearNow = useWearNow();
  const { navigate } = useRouter();
  const [menu, setMenu] = useState(false);
  const [planning, setPlanning] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const outfit = closet.outfits.find((o) => o.id === id);

  if (!closet.loaded) return <Frame crumbs={["Outfits", "Outfits"]} />;
  if (!outfit)
    return (
      <Frame crumbs={["Outfits", { label: "Outfits", to: `${BASE}/outfits` }]}>
        <EmptyState icon="star" title="This outfit is gone">
          It may have been deleted. Deleted outfits stay in Settings → Trash for 30 days.
        </EmptyState>
      </Frame>
    );

  const pieces = outfit.itemIds.map((i) => closet.itemById.get(i)).filter((i): i is Item => !!i);
  const missing = outfit.itemIds.length - pieces.length;
  const away = pieces.filter((i) => i.laundry !== "clean" || i.status !== "owned");
  const stats = closet.stats.outfits.get(outfit.id);
  const wears = closet.wears.filter((w) => w.outfitId === outfit.id);
  const plans = closet.plans.filter((p) => p.outfitId === outfit.id && p.date >= today());

  const duplicate = async () => {
    const { id: _i, favourite: _f, createdAt: _c, updatedAt: _u, ...data } = outfit;
    const o = await act.createOutfit({ ...data, name: `${outfit.name} (copy)` });
    navigate(`${BASE}/o/${o.id}/edit`);
  };
  const remove = async () => {
    if (await dialog.confirm(`Delete ${outfit.name}? Its plans go too; your wear log keeps its days. It stays in Settings → Trash for 30 days.`, { confirmLabel: "Delete", danger: true })) {
      await act.deleteOutfit(outfit.id);
      navigate(`${BASE}/outfits`);
    }
  };

  return (
    <Frame
      crumbs={["Outfits", { label: "Outfits", to: `${BASE}/outfits` }, outfit.name]}
      actions={
        <div className="of-head">
          <FavButton on={outfit.favourite} onToggle={() => void act.updateOutfit(outfit.id, { favourite: !outfit.favourite })} />
          <Button size="sm" variant="secondary" icon="check" onClick={() => void wearNow({ outfitId: outfit.id })}>
            Wore it today
          </Button>
          <Button size="sm" variant="ghost" icon="calendar" onClick={() => setPlanning(true)}>
            Plan
          </Button>
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => navigate(`${BASE}/o/${outfit.id}/edit`)}>
            Edit
          </Button>
          <button ref={menuBtn} type="button" className="of-iconbtn" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <Icon name="more" size={14} />
          </button>
          <Menu open={menu} onClose={() => setMenu(false)} anchor={menuBtn} placement="bottom-end" aria-label="Outfit actions">
            <MenuItem icon="copy" onClick={() => (setMenu(false), void duplicate())}>
              Duplicate
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" danger onClick={() => (setMenu(false), void remove())}>
              Delete
            </MenuItem>
          </Menu>
        </div>
      }
    >
      <div className="of-detail of-detail--outfit">
        <div className="of-detail__photo">
          <OutfitPicture outfit={outfit} items={closet.itemById} />
        </div>
        <div className="of-detail__body">
          <div>
            <h1 className="of-detail__title">{outfit.name}</h1>
            {(outfit.tags.length > 0 || outfit.seasons.length > 0) && (
              <p className="of-detail__tags">
                {outfit.tags.map((t) => (
                  <button key={t} type="button" className="of-chip" onClick={() => navigate(`${BASE}/outfits?tag=${encodeURIComponent(t)}`)}>
                    {t}
                  </button>
                ))}
                {outfit.seasons.map((s) => (
                  <span key={s} className="of-chip of-chip--static">
                    {SEASONS.find((x) => x.id === s)?.label}
                  </span>
                ))}
              </p>
            )}
          </div>
          <div className="of-detail__stats">
            <span>
              <strong>{stats?.count ?? 0}</strong> {stats?.count === 1 ? "wear" : "wears"}
            </span>
            <span>{stats?.last ? `Last worn ${dayPhrase(stats.last)}` : "Not worn yet"}</span>
          </div>
          {away.length > 0 && (
            <p className="of-warn">
              <Icon name="repeat" size={14} />
              {away.length === 1 ? `${away[0].name} is` : `${away.length} pieces are`} {away.every((i) => i.status === "owned") ? "in the wash" : "not in your wardrobe"} right now.
            </p>
          )}
          {plans.length > 0 && (
            <p className="of-hint">
              Planned for {plans.map((p) => dayLabel(p.date)).join(", ")}.{" "}
              <button type="button" className="of-inline" onClick={() => navigate(`${BASE}/plan`)}>
                See the plan
              </button>
            </p>
          )}
          {outfit.notes && <p className="of-notes">{outfit.notes}</p>}
        </div>
      </div>

      <section className="of-section">
        <h2 className="cx-label of-section__head">
          Pieces <span className="of-count">{pieces.length}</span>
        </h2>
        {pieces.length ? (
          <ul className="of-grid">
            {pieces.map((i) => (
              <ItemTile key={i.id} item={i} stats={closet.stats.items.get(i.id)} onOpen={() => navigate(`${BASE}/i/${i.id}`)} />
            ))}
          </ul>
        ) : (
          <p className="of-hint">No pieces picked.</p>
        )}
        {missing > 0 && <p className="of-hint">{missing === 1 ? "One piece was" : `${missing} pieces were`} deleted from your wardrobe.</p>}
      </section>

      {wears.length > 0 && (
        <section className="of-section">
          <h2 className="cx-label of-section__head">
            Worn <span className="of-count">{wears.length}</span>
          </h2>
          <ul className="of-log">
            {wears.slice(0, 30).map((w) => (
              <li key={w.id}>
                <span className="of-log__day">{dayLabel(w.date)}</span>
                <span className="of-log__what">{w.note || " "}</span>
                <button type="button" className="of-iconbtn of-iconbtn--sm" aria-label={`Remove the wear on ${dayLabel(w.date)}`} onClick={() => void act.unwear(w.id)}>
                  <Icon name="x" size={12} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {planning && <PlanDialog onClose={() => setPlanning(false)} outfitId={outfit.id} />}
    </Frame>
  );
}
