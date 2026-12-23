import { useMemo, useState } from "react";
import { PageFrame, useRouter } from "@cortex/core";
import { BarChart, Button, EmptyState, Grid, Input, Panel, RankedBars, Stat, Toggle, dateLocale } from "@cortex/ui";
import { ARCHIVE_REASONS, CATEGORIES, COLOURS, LAUNDRY, daysBetween, type Item } from "../shared/types";
import { BASE, ItemTile, Swatch } from "./components";
import { dayLabel, formatPrice, today, useCloset, useOutfitActions, usePrefs } from "./data";
import { Frame } from "./frame";
import { ItemEditor } from "./item";

/* ------------------------------------------------------------ laundry */

export function LaundryPage() {
  const closet = useCloset();
  const act = useOutfitActions();
  const { navigate } = useRouter();
  const owned = closet.items.filter((i) => i.status === "owned");
  const groups = LAUNDRY.filter((l) => l.id !== "clean").map((l) => ({ ...l, items: owned.filter((i) => i.laundry === l.id) }));
  const all = groups.flatMap((g) => g.items);
  return (
    <Frame
      crumbs={["Outfits", "In the wash"]}
      actions={
        all.length > 0 && (
          <Button size="sm" variant="secondary" icon="check" onClick={() => void act.setLaundry(all.map((i) => i.id), "clean")}>
            Everything's clean
          </Button>
        )
      }
    >
      {closet.loaded && !all.length ? (
        <EmptyState icon="repeat" title="Everything's clean">
          Put a piece in the wash from its page, or turn on "Wearing something puts it in the wash" in Settings → Outfits.
        </EmptyState>
      ) : (
        groups
          .filter((g) => g.items.length)
          .map((g) => (
            <section key={g.id} className="of-section">
              <h2 className="cx-label of-section__head">
                {g.label} <span className="of-count">{g.items.length}</span>
                <button type="button" className="of-section__act" onClick={() => void act.setLaundry(g.items.map((i) => i.id), "clean")}>
                  All clean
                </button>
              </h2>
              <ul className="of-grid of-grid--small">
                {g.items.map((i) => (
                  <ItemTile
                    key={i.id}
                    item={{ ...i, laundry: "clean" }}
                    onOpen={() => navigate(`${BASE}/i/${i.id}`)}
                    note={
                      <button type="button" className="of-inline" onClick={(e) => (e.stopPropagation(), void act.setLaundry([i.id], "clean"))}>
                        Mark clean
                      </button>
                    }
                  />
                ))}
              </ul>
            </section>
          ))
      )}
    </Frame>
  );
}

/* ------------------------------------------------------------ wishlist */

export function WishlistPage() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const [adding, setAdding] = useState(false);
  const wish = closet.items.filter((i) => i.status === "wishlist").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const priced = wish.filter((i) => i.price !== null && i.currency === prefs.currency);
  const total = priced.reduce((s, i) => s + (i.price ?? 0), 0);
  return (
    <Frame
      crumbs={["Outfits", "Wishlist"]}
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={() => setAdding(true)}>
          Add to wishlist
        </Button>
      }
    >
      {closet.loaded && !wish.length ? (
        <EmptyState icon="basket" title="Your wishlist is empty" actions={<Button icon="plus" onClick={() => setAdding(true)}>Add something</Button>}>
          Keep things you'd like to buy here, with a link and a price. "Bought it" moves one into your wardrobe.
        </EmptyState>
      ) : (
        <>
          {priced.length > 0 && <p className="of-summary">{`${wish.length} ${wish.length === 1 ? "thing" : "things"} · ${formatPrice(total, prefs.currency)}${priced.length < wish.length ? " for those with a price" : " in all"}`}</p>}
          <ul className="of-grid">
            {wish.map((i) => (
              <ItemTile key={i.id} item={i} onOpen={() => navigate(`${BASE}/i/${i.id}`)} note={[formatPrice(i.price, i.currency), i.store].filter(Boolean).join(" · ") || undefined} />
            ))}
          </ul>
        </>
      )}
      {adding && <ItemEditor open onClose={() => setAdding(false)} initial={{ status: "wishlist" }} />}
    </Frame>
  );
}

/* ------------------------------------------------------------ archive */

export function ArchivePage() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const gone = closet.items.filter((i) => i.status === "archived").sort((a, b) => (b.archivedAt || b.updatedAt).localeCompare(a.archivedAt || a.updatedAt));
  return (
    <Frame crumbs={["Outfits", "Archive"]}>
      {closet.loaded && !gone.length ? (
        <EmptyState icon="archive" title="Nothing archived">
          Pieces you've sold, donated or worn out go here from their page (More → Archive), so their history stays.
        </EmptyState>
      ) : (
        <ul className="of-grid of-grid--small">
          {gone.map((i) => (
            <ItemTile
              key={i.id}
              item={i}
              stats={closet.stats.items.get(i.id)}
              onOpen={() => navigate(`${BASE}/i/${i.id}`)}
              note={[ARCHIVE_REASONS.find((r) => r.id === i.archivedReason)?.label, i.archivedAt && dayLabel(i.archivedAt)].filter(Boolean).join(" · ") || undefined}
            />
          ))}
        </ul>
      )}
    </Frame>
  );
}

/* ------------------------------------------------------------ stats */

const SIX_MONTHS = 183;

export function StatsPage() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const { prefs } = usePrefs();
  const t = today();
  const owned = useMemo(() => closet.items.filter((i) => i.status === "owned"), [closet.items]);
  const st = closet.stats.items;
  const inCurrency = owned.filter((i) => i.price !== null && i.currency === prefs.currency);
  const value = inCurrency.reduce((s, i) => s + (i.price ?? 0), 0);
  const wornPriced = inCurrency.filter((i) => (st.get(i.id)?.count ?? 0) > 0);
  const avgCpw = wornPriced.length ? Math.round(wornPriced.reduce((s, i) => s + (i.price ?? 0) / (st.get(i.id)?.count ?? 1), 0) / wornPriced.length) : null;
  const never = owned.filter((i) => !st.get(i.id)?.count);
  const idle = owned.filter((i) => {
    const last = st.get(i.id)?.last;
    return last && daysBetween(last, t) > SIX_MONTHS;
  });
  const most = [...owned].filter((i) => st.get(i.id)?.count).sort((a, b) => (st.get(b.id)?.count ?? 0) - (st.get(a.id)?.count ?? 0)).slice(0, 8);
  const best = [...wornPriced].sort((a, b) => (a.price ?? 0) / (st.get(a.id)?.count ?? 1) - (b.price ?? 0) / (st.get(b.id)?.count ?? 1)).slice(0, 5);

  // Wears per month, the last 12 months.
  const months = useMemo(() => {
    const now = new Date();
    const out: { key: string; label: string; value: number; highlight?: boolean }[] = [];
    for (let k = 11; k >= 0; k--) {
      const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      out.push({ key, label: d.toLocaleDateString(dateLocale(), { month: "short" }), value: 0, highlight: k === 0 });
    }
    const idx = new Map(out.map((m, i) => [m.key, i]));
    for (const w of closet.wears) {
      const i = idx.get(w.date.slice(0, 7));
      if (i !== undefined) out[i].value++;
    }
    return out;
  }, [closet.wears]);

  const byCategory = CATEGORIES.map((c) => ({ id: c.id, label: c.label, value: owned.filter((i) => i.category === c.id).length })).filter((r) => r.value).sort((a, b) => b.value - a.value);
  const byColour = COLOURS.map((c) => ({ ...c, n: owned.filter((i) => i.colours.includes(c.id)).length })).filter((c) => c.n).sort((a, b) => b.n - a.n);
  const colourTop = Math.max(1, ...byColour.map((c) => c.n));

  if (closet.loaded && !owned.length)
    return (
      <Frame crumbs={["Outfits", "Stats"]}>
        <EmptyState icon="pulse" title="No stats yet">
          Add clothes and log what you wear; this page fills in as you go.
        </EmptyState>
      </Frame>
    );

  const list = (items: Item[], note: (i: Item) => string) => (
    <ul className="of-rank">
      {items.map((i) => (
        <li key={i.id}>
          <button type="button" className="of-inline" onClick={() => navigate(`${BASE}/i/${i.id}`)}>
            {i.name}
          </button>
          <span>{note(i)}</span>
        </li>
      ))}
    </ul>
  );

  return (
    <Frame crumbs={["Outfits", "Stats"]}>
      <Grid>
        <Panel span={3}>
          <Stat label="Pieces" value={owned.length} />
        </Panel>
        <Panel span={3}>
          <Stat label="Outfits" value={closet.outfits.length} />
        </Panel>
        <Panel span={3}>
          <Stat label="Wardrobe value" value={formatPrice(value, prefs.currency) || "—"} />
        </Panel>
        <Panel span={3}>
          <Stat label="Average cost per wear" value={avgCpw !== null ? formatPrice(avgCpw, prefs.currency) : "—"} />
        </Panel>
        <Panel span={8} label="Wears per month">
          <BarChart bars={months} format={(v) => `${v} ${v === 1 ? "wear" : "wears"}`} formatTick={(v) => String(v)} height={180} label="Wears per month, last 12 months" />
        </Panel>
        <Panel span={4} label="Most worn">
          {most.length ? list(most, (i) => `${st.get(i.id)?.count}×`) : <p className="of-hint">Log what you wear to see this.</p>}
        </Panel>
        <Panel span={4} label="By category">
          <RankedBars rows={byCategory} format={(v) => String(v)} />
        </Panel>
        <Panel span={4} label="By colour">
          <ul className="of-colourbars">
            {byColour.map((c) => (
              <li key={c.id}>
                <Swatch id={c.id} size={12} />
                <span className="of-colourbars__label">{c.label}</span>
                <span className="of-colourbars__track">
                  <span style={{ width: `${(c.n / colourTop) * 100}%`, background: c.hex || undefined }} className={c.id === "multi" ? "of-swatch--multi" : undefined} />
                </span>
                <span className="of-colourbars__n">{c.n}</span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel span={4} label="Best value" meta="lowest cost per wear">
          {best.length ? list(best, (i) => formatPrice(Math.round((i.price ?? 0) / (st.get(i.id)?.count ?? 1)), i.currency)) : <p className="of-hint">Add prices and log wears to see this.</p>}
        </Panel>
        <Panel span={6} label="Never worn" meta={String(never.length)}>
          {never.length ? list(never.slice(0, 10), (i) => (i.purchaseDate ? `Bought ${dayLabel(i.purchaseDate)}` : "")) : <p className="of-hint">You've worn everything at least once.</p>}
        </Panel>
        <Panel span={6} label="Not worn in 6 months" meta={String(idle.length)}>
          {idle.length ? list(idle.slice(0, 10), (i) => `Last ${dayLabel(st.get(i.id)?.last ?? "")}`) : <p className="of-hint">Nothing's been left behind.</p>}
        </Panel>
      </Grid>
      {inCurrency.length < owned.filter((i) => i.price !== null).length && <p className="of-hint of-stats-note">Value and cost per wear count prices in {prefs.currency} only.</p>}
    </Frame>
  );
}

/* ------------------------------------------------------------ settings */

export function OutfitsSettings() {
  const { prefs, setPrefs, loaded } = usePrefs();
  const [currency, setCurrency] = useState(prefs.currency);
  const valid = /^[A-Z]{3}$/.test(currency.trim().toUpperCase());
  return (
    <PageFrame crumbs={["Settings", "Outfits"]} title="Outfits" subtitle="How Outfits counts money and laundry.">
      <Grid>
        <Panel span={7} label="Outfits">
          <div className="settings-stack">
            <Toggle checked={prefs.wearToWash} disabled={!loaded} onChange={(v) => setPrefs({ wearToWash: v })} label="Wearing something puts it in the wash" />
            <p className="settings-muted">Logging a wear marks its pieces "In the wash" until you mark them clean.</p>
            <Input
              label="Currency for new prices"
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value.toUpperCase())}
              onBlur={() => valid && setPrefs({ currency: currency.trim().toUpperCase() })}
              invalid={!valid}
              hint={valid ? "A three-letter code, like EUR, GBP or USD. Stats count prices in this currency." : "Use a three-letter code, like EUR."}
              disabled={!loaded}
            />
          </div>
        </Panel>
      </Grid>
    </PageFrame>
  );
}
