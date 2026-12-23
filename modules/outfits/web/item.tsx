import { useMemo, useRef, useState, type ReactNode } from "react";
import { useDialog, useRouter } from "@cortex/core";
import { Button, DateField, EmptyState, Icon, Input, Menu, MenuItem, MenuSeparator, Modal, Segmented } from "@cortex/ui";
import { ARCHIVE_REASONS, blankItem, CATEGORIES, categoryLabel, COLOURS, LAUNDRY, SEASONS, type CategoryId, type Item, type ItemData, type ItemStatus, type Laundry } from "../shared/types";
import { BASE, ColourPicker, FavButton, ItemPhoto, OutfitTile, PhotoField, SeasonChips, Swatch, TagInput } from "./components";
import { dayLabel, dayPhrase, formatPrice, parsePrice, priceText, today, useCloset, useOutfitActions, usePrefs } from "./data";
import { Frame, useWearNow } from "./frame";

/** Common kinds per category, offered as suggestions (any text is fine). */
const KINDS: Partial<Record<CategoryId, string[]>> = {
  tops: ["T-shirt", "Shirt", "Polo", "Blouse", "Vest", "Long-sleeve top", "Overshirt"],
  knitwear: ["Jumper", "Cardigan", "Hoodie", "Sweatshirt", "Zip-up"],
  bottoms: ["Jeans", "Chinos", "Trousers", "Shorts", "Joggers", "Leggings"],
  dresses: ["Midi dress", "Maxi dress", "Mini dress", "Jumpsuit"],
  outerwear: ["Coat", "Jacket", "Rain jacket", "Puffer", "Blazer", "Gilet"],
  suits: ["Suit", "Suit jacket", "Suit trousers", "Waistcoat"],
  shoes: ["Trainers", "Boots", "Loafers", "Sandals", "Heels", "Dress shoes"],
  bags: ["Backpack", "Tote", "Crossbody", "Holdall"],
  accessories: ["Belt", "Scarf", "Hat", "Cap", "Gloves", "Sunglasses", "Tie"],
  jewellery: ["Watch", "Ring", "Necklace", "Bracelet", "Earrings"],
};

/* ------------------------------------------------------------ editor */

/** Add or edit an item. `initial` without an id adds one. */
export function ItemEditor({ open, onClose, item, initial, onSaved }: { open: boolean; onClose: () => void; item?: Item; initial?: Partial<ItemData>; onSaved?: (item: Item) => void }) {
  const { prefs } = usePrefs();
  const closet = useCloset();
  const act = useOutfitActions();
  const [d, setD] = useState<ItemData>(() => (item ? { ...item } : blankItem({ currency: prefs.currency, ...initial })));
  const [price, setPrice] = useState(() => priceText(d.price, d.currency));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ItemData>) => setD((x) => ({ ...x, ...patch }));
  const tagSuggestions = useMemo(() => {
    const seen = new Map<string, number>();
    for (const i of closet.items) for (const t of i.tags) seen.set(t, (seen.get(t) ?? 0) + 1);
    return [...seen.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [closet.items]);
  const brands = useMemo(() => [...new Set(closet.items.map((i) => i.brand).filter(Boolean))].sort(), [closet.items]);

  const save = async () => {
    const p = parsePrice(price, d.currency);
    if (p === undefined) return setError("The price should be a number, like 24.99.");
    if (!d.name.trim()) return setError("Give it a name.");
    setBusy(true);
    setError(null);
    try {
      const data = { ...d, price: p };
      const saved = item ? await act.updateItem(item.id, data) : await act.createItem(data);
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "It didn't save.");
    } finally {
      setBusy(false);
    }
  };

  const wish = d.status === "wishlist";
  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      dismissable={false}
      title={item ? `Edit ${item.name}` : wish ? "Add to your wishlist" : "Add to your wardrobe"}
      footer={
        <>
          {error && <p className="of-error of-modal-error" role="alert">{error}</p>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : item ? "Save" : wish ? "Add to wishlist" : "Add to wardrobe"}
          </Button>
        </>
      }
    >
      <form
        className="of-editor"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="of-editor__side">
          <PhotoField value={d.photo} onChange={(photo) => set({ photo })} hint="A photo on a plain background works best." />
          {!item && (
            <Segmented
              size="sm"
              aria-label="Where it goes"
              options={[
                { value: "owned", label: "I own it" },
                { value: "wishlist", label: "Wishlist" },
              ]}
              value={d.status}
              onChange={(v) => set({ status: v as ItemStatus })}
            />
          )}
        </div>
        <div className="of-editor__main">
          <Input label="Name" required autoFocus value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="White oxford shirt" />
          <div className="of-row2">
            <label className="cx-field">
              <span className="cx-label cx-field__label">Category</span>
              <select className="cx-select" value={d.category} onChange={(e) => set({ category: e.target.value as CategoryId })}>
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <Input label="Type" value={d.kind} onChange={(e) => set({ kind: e.target.value })} list="of-kinds" placeholder={KINDS[d.category]?.[0] ?? ""} />
            <datalist id="of-kinds">
              {(KINDS[d.category] ?? []).map((k) => (
                <option key={k} value={k} />
              ))}
            </datalist>
          </div>
          <div className="of-row2">
            <Input label="Brand" value={d.brand} onChange={(e) => set({ brand: e.target.value })} list="of-brands" />
            <datalist id="of-brands">
              {brands.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
            <Input label="Size" value={d.size} onChange={(e) => set({ size: e.target.value })} placeholder="M, 32/32, 9" />
          </div>
          <div className="cx-field">
            <span className="cx-label cx-field__label">Colours</span>
            <ColourPicker value={d.colours} onChange={(colours) => set({ colours })} />
          </div>
          <Input label="Materials" value={d.materials} onChange={(e) => set({ materials: e.target.value })} placeholder="100% cotton" />
          <div className="cx-field">
            <span className="cx-label cx-field__label">Seasons</span>
            <SeasonChips value={d.seasons} onChange={(seasons) => set({ seasons })} />
          </div>
          <div className="cx-field">
            <span className="cx-label cx-field__label">Tags</span>
            <TagInput value={d.tags} onChange={(tags) => set({ tags })} suggestions={tagSuggestions} />
          </div>
          <div className="of-row3">
            {!wish && <DateField label="Bought" value={d.purchaseDate} max={today()} onChange={(purchaseDate) => set({ purchaseDate })} />}
            <Input label={`Price (${d.currency})`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" />
            <Input label={wish ? "Shop" : "From"} value={d.store} onChange={(e) => set({ store: e.target.value })} />
          </div>
          <Input label="Link" type="url" value={d.link} onChange={(e) => set({ link: e.target.value })} placeholder="https://" hint={wish ? "Where to buy it." : "The product page, if you have it."} />
          <label className="cx-field">
            <span className="cx-label cx-field__label">Care</span>
            <textarea className="cx-textarea" rows={2} value={d.care} onChange={(e) => set({ care: e.target.value })} placeholder="Wash at 30°, hang to dry" />
          </label>
          <label className="cx-field">
            <span className="cx-label cx-field__label">Notes</span>
            <textarea className="cx-textarea" rows={3} value={d.notes} onChange={(e) => set({ notes: e.target.value })} />
          </label>
          <button type="submit" hidden />
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------ page */

export function ItemPage({ id }: { id: string }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const dialog = useDialog();
  const wearNow = useWearNow();
  const { navigate } = useRouter();
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const item = closet.items.find((i) => i.id === id);

  if (!closet.loaded) return <Frame crumbs={["Outfits", "Wardrobe"]} />;
  if (!item)
    return (
      <Frame crumbs={["Outfits", { label: "Wardrobe", to: BASE }]}>
        <EmptyState icon="shirt" title="This item isn't in your wardrobe">
          It may have been deleted. Deleted items stay in Settings → Trash for 30 days.
        </EmptyState>
      </Frame>
    );

  const stats = closet.stats.items.get(item.id);
  const inOutfits = closet.outfits.filter((o) => o.itemIds.includes(item.id));
  const wears = closet.wears.filter((w) => w.itemIds.includes(item.id));
  const cpw = item.price !== null && stats?.count ? Math.round(item.price / stats.count) : null;
  const listCrumb = item.status === "wishlist" ? { label: "Wishlist", to: `${BASE}/wishlist` } : item.status === "archived" ? { label: "Archive", to: `${BASE}/archive` } : { label: "Wardrobe", to: BASE };
  const reason = ARCHIVE_REASONS.find((r) => r.id === item.archivedReason)?.label;

  const archive = async () => {
    const r = await dialog.choose(`What happened to ${item.name}?`, ARCHIVE_REASONS.map((x) => ({ label: x.label, value: x.id })));
    if (r) await act.updateItem(item.id, { status: "archived", archivedReason: r as Item["archivedReason"], archivedAt: today() });
  };
  const remove = async () => {
    if (await dialog.confirm(`Delete ${item.name}? Outfits that use it lose it, and it stays in Settings → Trash for 30 days.`, { confirmLabel: "Delete", danger: true })) {
      await act.deleteItem(item.id);
      navigate(listCrumb.to);
    }
  };

  const facts: [string, ReactNode][] = [
    ["Category", [categoryLabel(item.category), item.kind].filter(Boolean).join(" · ")],
    ["Size", item.size],
    [
      "Colours",
      item.colours.length ? (
        <span className="of-facts__colours">
          {item.colours.map((c) => (
            <span key={c}>
              <Swatch id={c} /> {COLOURS.find((x) => x.id === c)?.label}
            </span>
          ))}
        </span>
      ) : null,
    ],
    ["Materials", item.materials],
    ["Seasons", item.seasons.map((s) => SEASONS.find((x) => x.id === s)?.label).join(", ")],
    ["Tags", item.tags.join(", ")],
    [item.status === "wishlist" ? "Price" : "Bought", [item.purchaseDate && dayLabel(item.purchaseDate), item.store, formatPrice(item.price, item.currency)].filter(Boolean).join(" · ")],
    ["Cost per wear", cpw !== null ? formatPrice(cpw, item.currency) : null],
    ["Care", item.care],
    ["Status", item.status === "archived" ? [reason, item.archivedAt && dayLabel(item.archivedAt)].filter(Boolean).join(" · ") : null],
  ];

  return (
    <Frame
      crumbs={["Outfits", listCrumb, item.name]}
      actions={
        <div className="of-head">
          <FavButton on={item.favourite} onToggle={() => void act.updateItem(item.id, { favourite: !item.favourite })} />
          {item.status === "owned" && (
            <Button size="sm" variant="secondary" icon="check" onClick={() => void wearNow({ itemIds: [item.id] })}>
              Wore it today
            </Button>
          )}
          {item.status === "wishlist" && (
            <Button size="sm" variant="secondary" icon="basket" onClick={() => void act.updateItem(item.id, { status: "owned", purchaseDate: today() })}>
              Bought it
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <button ref={menuBtn} type="button" className="of-iconbtn" aria-label="More" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <Icon name="more" size={14} />
          </button>
          <Menu open={menu} onClose={() => setMenu(false)} anchor={menuBtn} placement="bottom-end" aria-label="Item actions">
            {item.status === "owned" && (
              <MenuItem icon="star" onClick={() => (setMenu(false), navigate(`${BASE}/outfits/new?with=${item.id}`))}>
                Make an outfit with it
              </MenuItem>
            )}
            {item.status === "owned" && (
              <MenuItem icon="archive" onClick={() => (setMenu(false), void archive())}>
                Archive…
              </MenuItem>
            )}
            {item.status !== "owned" && (
              <MenuItem icon="undo" onClick={() => (setMenu(false), void act.updateItem(item.id, { status: "owned", archivedReason: "", archivedAt: "" }))}>
                Move to wardrobe
              </MenuItem>
            )}
            <MenuSeparator />
            <MenuItem icon="trash" danger onClick={() => (setMenu(false), void remove())}>
              Delete
            </MenuItem>
          </Menu>
        </div>
      }
    >
      <div className="of-detail">
        <div className="of-detail__photo">
          <ItemPhoto item={item} />
        </div>
        <div className="of-detail__body">
          <div>
            <h1 className="of-detail__title">{item.name}</h1>
            {item.brand && <p className="of-detail__sub">{item.brand}</p>}
          </div>
          {item.status === "owned" && (
            <div className="of-detail__stats">
              <span>
                <strong>{stats?.count ?? 0}</strong> {stats?.count === 1 ? "wear" : "wears"}
              </span>
              <span>{stats?.last ? `Last worn ${dayPhrase(stats.last)}` : "Not worn yet"}</span>
            </div>
          )}
          {item.status === "owned" && (
            <Segmented size="sm" aria-label="Laundry" options={LAUNDRY.map((l) => ({ value: l.id, label: l.label }))} value={item.laundry} onChange={(v) => void act.updateItem(item.id, { laundry: v as Laundry })} />
          )}
          <dl className="of-facts">
            {facts
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            {item.link && (
              <div>
                <dt>Link</dt>
                <dd>
                  <a href={item.link} target="_blank" rel="noreferrer noopener" className="of-link">
                    {(() => {
                      try {
                        return new URL(item.link).host.replace(/^www\./, "");
                      } catch {
                        return item.link;
                      }
                    })()}
                    <Icon name="arrow-up-right" size={12} />
                  </a>
                </dd>
              </div>
            )}
          </dl>
          {item.notes && <p className="of-notes">{item.notes}</p>}
        </div>
      </div>

      {item.status === "owned" && (
        <section className="of-section">
          <h2 className="cx-label of-section__head">
            In outfits <span className="of-count">{inOutfits.length}</span>
          </h2>
          {inOutfits.length ? (
            <ul className="of-grid">
              {inOutfits.map((o) => (
                <OutfitTile key={o.id} outfit={o} items={closet.itemById} stats={closet.stats.outfits.get(o.id)} onOpen={() => navigate(`${BASE}/o/${o.id}`)} />
              ))}
            </ul>
          ) : (
            <p className="of-hint">
              Not in an outfit yet.{" "}
              <button type="button" className="of-inline" onClick={() => navigate(`${BASE}/outfits/new?with=${item.id}`)}>
                Make one with it
              </button>
            </p>
          )}
        </section>
      )}

      {wears.length > 0 && (
        <section className="of-section">
          <h2 className="cx-label of-section__head">
            Worn <span className="of-count">{wears.length}</span>
          </h2>
          <ul className="of-log">
            {wears.slice(0, 30).map((w) => (
              <li key={w.id}>
                <span className="of-log__day">{dayLabel(w.date)}</span>
                <span className="of-log__what">{w.outfitId ? closet.outfitById.get(w.outfitId)?.name ?? "An outfit you deleted" : "On its own or with other pieces"}</span>
                {w.note && <span className="of-log__note">{w.note}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {editing && <ItemEditor open onClose={() => setEditing(false)} item={item} />}
    </Frame>
  );
}
