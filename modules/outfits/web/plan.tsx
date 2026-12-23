import { useMemo, useState } from "react";
import { useAction, useDialog, useRouter, type AddItemsInput, type AddItemsResult } from "@cortex/core";
import { Button, Checkbox, DateField, EmptyState, Icon, Input, Modal, Segmented } from "@cortex/ui";
import { categoryLabel, CATEGORIES, daysBetween, packingList, type Item, type Outfit, type Plan, type Trip } from "../shared/types";
import { BASE, ItemPhoto, ItemPicker, OutfitPicture } from "./components";
import { dayLabel, today, useCloset, useOutfitActions } from "./data";
import { Frame, useWearNow } from "./frame";

const DAYS_AHEAD = 14;

/* ------------------------------------------------------------ dialogs */

function OutfitSelect({ outfits, value, onChange }: { outfits: Outfit[]; value: string; onChange: (id: string) => void }) {
  const sorted = [...outfits].sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name));
  return (
    <label className="cx-field">
      <span className="cx-label cx-field__label">Outfit</span>
      <select className="cx-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">No outfit, just a note</option>
        {sorted.map((o) => (
          <option key={o.id} value={o.id}>
            {o.favourite ? "♥ " : ""}
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Plan an outfit (or a note) for a day. With `outfitId` the outfit is fixed; with `plan` it edits that plan. */
export function PlanDialog({ onClose, outfitId, date, plan }: { onClose: () => void; outfitId?: string; date?: string; plan?: Plan }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const [day, setDay] = useState(plan?.date ?? date ?? today());
  const [outfit, setOutfit] = useState(plan?.outfitId ?? outfitId ?? "");
  const [note, setNote] = useState(plan?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const fixed = outfitId ? closet.outfitById.get(outfitId) : undefined;
  const save = async () => {
    if (!day) return setError("Pick a day.");
    if (!outfit && !note.trim()) return setError("Pick an outfit or write a note.");
    try {
      if (plan) await act.updatePlan(plan.id, { date: day, outfitId: outfit || null, note });
      else await act.plan({ date: day, outfitId: outfit || null, note });
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "It didn't save.");
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={plan ? "Change the plan" : fixed ? `Plan ${fixed.name}` : "Plan an outfit"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            {plan ? "Save" : "Plan it"}
          </Button>
        </>
      }
    >
      <form
        className="of-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <DateField label="Day" value={day} onChange={setDay} required />
        {!fixed && <OutfitSelect outfits={closet.outfits} value={outfit} onChange={setOutfit} />}
        <Input label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Dinner at Sam's" />
        {error && <p className="of-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

/** Log a day you wore something: an outfit, or pieces on their own. */
function LogWearDialog({ onClose }: { onClose: () => void }) {
  const closet = useCloset();
  const wearNow = useWearNow();
  const [day, setDay] = useState(today());
  const [mode, setMode] = useState<"outfit" | "pieces">(closet.outfits.length ? "outfit" : "pieces");
  const [outfit, setOutfit] = useState("");
  const [items, setItems] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (mode === "outfit" && !outfit) return setError("Pick an outfit.");
    if (mode === "pieces" && !items.length) return setError("Pick what you wore.");
    try {
      await wearNow(mode === "outfit" ? { outfitId: outfit, date: day, note, quiet: true } : { itemIds: items, date: day, note, quiet: true });
      onClose();
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "It didn't save.");
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size={mode === "pieces" ? "xl" : "sm"}
      dismissable={false}
      title="Log what you wore"
      footer={
        <>
          {error && <p className="of-error of-modal-error" role="alert">{error}</p>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            Log it
          </Button>
        </>
      }
    >
      <div className="of-form">
        <div className="of-row2">
          <DateField label="Day" value={day} max={today()} onChange={setDay} required />
          <Input label="Note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Office, then the cinema" />
        </div>
        <Segmented
          size="sm"
          aria-label="What you wore"
          options={[
            { value: "outfit", label: "An outfit" },
            { value: "pieces", label: "Pieces" },
          ]}
          value={mode}
          onChange={(v) => setMode(v as "outfit" | "pieces")}
        />
        {mode === "outfit" ? <OutfitSelect outfits={closet.outfits} value={outfit} onChange={setOutfit} /> : <ItemPicker items={closet.items} selected={items} onChange={setItems} />}
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------ plan page */

function PlanCard({ plan, onEdit }: { plan: Plan; onEdit: () => void }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const { navigate } = useRouter();
  const outfit = plan.outfitId ? closet.outfitById.get(plan.outfitId) : undefined;
  const past = plan.date <= today();
  return (
    <div className="of-plan">
      {outfit && (
        <button type="button" className="of-plan__pic" onClick={() => navigate(`${BASE}/o/${outfit.id}`)} aria-label={`Open ${outfit.name}`}>
          <OutfitPicture outfit={outfit} items={closet.itemById} />
        </button>
      )}
      <div className="of-plan__text">
        <span className="of-plan__name">{outfit?.name ?? (plan.outfitId ? "An outfit you deleted" : plan.note)}</span>
        {outfit && plan.note && <span className="of-plan__note">{plan.note}</span>}
      </div>
      <div className="of-plan__actions">
        {past && outfit && (
          <Button size="sm" variant="secondary" icon="check" onClick={() => void act.wearPlan(plan.id)}>
            Wore it
          </Button>
        )}
        <button type="button" className="of-iconbtn of-iconbtn--sm" aria-label="Change the plan" onClick={onEdit}>
          <Icon name="pencil" size={12} />
        </button>
        <button type="button" className="of-iconbtn of-iconbtn--sm" aria-label="Remove the plan" onClick={() => void act.deletePlan(plan.id)}>
          <Icon name="x" size={12} />
        </button>
      </div>
    </div>
  );
}

export function PlanPage() {
  const closet = useCloset();
  const act = useOutfitActions();
  const { navigate } = useRouter();
  const [dialog, setDialog] = useState<{ date?: string; plan?: Plan } | null>(null);
  const [logging, setLogging] = useState(false);
  const t = today();
  const days = useMemo(() => Array.from({ length: DAYS_AHEAD }, (_, i) => today(i)), []);
  const overdue = closet.plans.filter((p) => p.date < t);
  const later = closet.plans.filter((p) => p.date > days[days.length - 1]);
  const log = closet.wears.slice(0, 60);
  const trips = closet.trips.filter((tr) => tr.end >= t);

  return (
    <Frame
      crumbs={["Outfits", "Plan"]}
      actions={
        <div className="of-head">
          <Button size="sm" variant="ghost" icon="check" onClick={() => setLogging(true)}>
            Log a day
          </Button>
          <Button size="sm" variant="secondary" icon="plus" onClick={() => setDialog({})}>
            Plan an outfit
          </Button>
        </div>
      }
    >
      {overdue.length > 0 && (
        <section className="of-section">
          <h2 className="cx-label of-section__head">Did you wear these?</h2>
          <ul className="of-days">
            {overdue.map((p) => (
              <li key={p.id} className="of-day">
                <span className="of-day__label">{dayLabel(p.date)}</span>
                <div className="of-day__plans">
                  <PlanCard plan={p} onEdit={() => setDialog({ plan: p })} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="of-section">
        <h2 className="cx-label of-section__head">Next two weeks</h2>
        <ul className="of-days">
          {days.map((d) => {
            const plans = closet.plans.filter((p) => p.date === d);
            const trip = trips.find((tr) => tr.start <= d && tr.end >= d);
            const weekend = [0, 6].includes(new Date(`${d}T12:00:00`).getDay());
            return (
              <li key={d} className={`of-day${d === t ? " is-today" : ""}${weekend ? " is-weekend" : ""}`}>
                <span className="of-day__label">
                  {dayLabel(d)}
                  {trip && (
                    <button type="button" className="of-day__trip" onClick={() => navigate(`${BASE}/t/${trip.id}`)}>
                      {trip.name}
                    </button>
                  )}
                </span>
                <div className="of-day__plans">
                  {plans.map((p) => (
                    <PlanCard key={p.id} plan={p} onEdit={() => setDialog({ plan: p })} />
                  ))}
                  <button type="button" className="of-day__add" onClick={() => setDialog({ date: d })} aria-label={`Plan an outfit for ${dayLabel(d)}`}>
                    <Icon name="plus" size={12} /> {plans.length ? "Another" : "Plan"}
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
        {later.length > 0 && (
          <p className="of-hint">
            Later: {later.map((p) => `${dayLabel(p.date)} (${(p.outfitId && closet.outfitById.get(p.outfitId)?.name) || p.note})`).join(", ")}.
          </p>
        )}
      </section>

      <section className="of-section">
        <h2 className="cx-label of-section__head">
          Wear log <span className="of-count">{closet.wears.length}</span>
        </h2>
        {log.length === 0 ? (
          <p className="of-hint">Nothing logged yet. Press "Wore it today" on an outfit or item, or log a day here.</p>
        ) : (
          <ul className="of-log">
            {log.map((w) => {
              const o = w.outfitId ? closet.outfitById.get(w.outfitId) : undefined;
              const pieces = w.itemIds.map((i) => closet.itemById.get(i)).filter((i): i is Item => !!i);
              return (
                <li key={w.id}>
                  <span className="of-log__day">{dayLabel(w.date)}</span>
                  <span className="of-log__what">
                    {o ? (
                      <button type="button" className="of-inline" onClick={() => navigate(`${BASE}/o/${o.id}`)}>
                        {o.name}
                      </button>
                    ) : (
                      pieces.map((i) => i.name).join(", ") || "Pieces you deleted"
                    )}
                    {w.note && <span className="of-log__note"> · {w.note}</span>}
                  </span>
                  <button type="button" className="of-iconbtn of-iconbtn--sm" aria-label={`Remove the wear on ${dayLabel(w.date)}`} onClick={() => void act.unwear(w.id)}>
                    <Icon name="x" size={12} />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {dialog && <PlanDialog onClose={() => setDialog(null)} date={dialog.date} plan={dialog.plan} />}
      {logging && <LogWearDialog onClose={() => setLogging(false)} />}
    </Frame>
  );
}

/* ------------------------------------------------------------ trips */

function TripDialog({ onClose, trip }: { onClose: () => void; trip?: Trip }) {
  const act = useOutfitActions();
  const { navigate } = useRouter();
  const [name, setName] = useState(trip?.name ?? "");
  const [start, setStart] = useState(trip?.start ?? today(7));
  const [end, setEnd] = useState(trip?.end ?? today(10));
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!name.trim()) return setError("Give the trip a name.");
    if (!start || !end) return setError("Pick the days.");
    if (end < start) return setError("The trip ends before it starts.");
    try {
      if (trip) {
        await act.updateTrip(trip.id, { name, start, end });
        onClose();
      } else {
        const t = await act.createTrip({ name, start, end, outfitIds: [], itemIds: [], packed: [], notes: "" });
        navigate(`${BASE}/t/${t.id}`);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "It didn't save.");
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      size="sm"
      title={trip ? "Change the trip" : "New trip"}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()}>
            {trip ? "Save" : "Start packing"}
          </Button>
        </>
      }
    >
      <form
        className="of-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Lisbon" autoFocus />
        <div className="of-row2">
          <DateField label="From" value={start} onChange={(v) => (setStart(v), v > end && setEnd(v))} required />
          <DateField label="To" value={end} min={start} onChange={setEnd} required />
        </div>
        {error && <p className="of-error" role="alert">{error}</p>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const nights = (t: Trip) => daysBetween(t.start, t.end);
const tripDates = (t: Trip) => `${dayLabel(t.start)} – ${dayLabel(t.end)} · ${nights(t) === 0 ? "a day" : `${nights(t)} ${nights(t) === 1 ? "night" : "nights"}`}`;

export function TripsPage() {
  const closet = useCloset();
  const { navigate } = useRouter();
  const [creating, setCreating] = useState(false);
  const t = today();
  const upcoming = closet.trips.filter((tr) => tr.end >= t);
  const past = closet.trips.filter((tr) => tr.end < t).reverse();
  const row = (tr: Trip) => {
    const list = packingList(tr, closet.outfits);
    const packed = list.filter((id) => tr.packed.includes(id)).length;
    return (
      <li key={tr.id}>
        <button type="button" className="of-trip" onClick={() => navigate(`${BASE}/t/${tr.id}`)}>
          <span className="of-trip__name">{tr.name}</span>
          <span className="of-trip__dates">{tripDates(tr)}</span>
          <span className="of-trip__packed">{list.length ? `${packed} of ${list.length} packed` : "Nothing picked yet"}</span>
        </button>
      </li>
    );
  };
  return (
    <Frame
      crumbs={["Outfits", "Trips"]}
      actions={
        <Button size="sm" variant="secondary" icon="plus" onClick={() => setCreating(true)}>
          New trip
        </Button>
      }
    >
      {closet.loaded && !closet.trips.length ? (
        <EmptyState icon="map" title="No trips yet" actions={<Button icon="plus" onClick={() => setCreating(true)}>New trip</Button>}>
          Pick outfits for a trip and Cortex makes the packing list.
        </EmptyState>
      ) : (
        <>
          {upcoming.length > 0 && (
            <section className="of-section">
              <h2 className="cx-label of-section__head">Coming up</h2>
              <ul className="of-trips">{upcoming.map(row)}</ul>
            </section>
          )}
          {past.length > 0 && (
            <section className="of-section">
              <h2 className="cx-label of-section__head">Past trips</h2>
              <ul className="of-trips">{past.map(row)}</ul>
            </section>
          )}
        </>
      )}
      {creating && <TripDialog onClose={() => setCreating(false)} />}
    </Frame>
  );
}

function OutfitChooser({ onClose, selected, onChange }: { onClose: () => void; selected: string[]; onChange: (ids: string[]) => void }) {
  const closet = useCloset();
  const [ids, setIds] = useState(selected);
  const sorted = [...closet.outfits].sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.name.localeCompare(b.name));
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="Outfits for the trip"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => (onChange(ids), onClose())}>
            Done
          </Button>
        </>
      }
    >
      {sorted.length === 0 ? (
        <p className="of-hint">Make some outfits first.</p>
      ) : (
        <ul className="of-grid of-grid--small">
          {sorted.map((o) => {
            const on = ids.includes(o.id);
            return (
              <li key={o.id} className={`of-tile of-tile--outfit${on ? " is-selected" : ""}`}>
                <button type="button" className="of-tile__hit" aria-pressed={on} onClick={() => setIds(on ? ids.filter((x) => x !== o.id) : [...ids, o.id])}>
                  <OutfitPicture outfit={o} items={closet.itemById} className="of-tile__photo" />
                  <span className="of-tile__text">
                    <span className="of-tile__name">{o.name}</span>
                  </span>
                </button>
                <span className="of-tile__check" aria-hidden>
                  <Icon name={on ? "check" : "plus"} size={12} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Modal>
  );
}

function ExtrasChooser({ onClose, selected, onChange }: { onClose: () => void; selected: string[]; onChange: (ids: string[]) => void }) {
  const closet = useCloset();
  const [ids, setIds] = useState(selected);
  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      title="More pieces to pack"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => (onChange(ids), onClose())}>
            Done
          </Button>
        </>
      }
    >
      <ItemPicker items={closet.items} selected={ids} onChange={setIds} />
    </Modal>
  );
}

export function TripPage({ id }: { id: string }) {
  const closet = useCloset();
  const act = useOutfitActions();
  const dialog = useDialog();
  const { navigate } = useRouter();
  const addToList = useAction<AddItemsInput, AddItemsResult | null>("lists.addItems");
  const [editing, setEditing] = useState(false);
  const [choosing, setChoosing] = useState<"outfits" | "extras" | null>(null);
  const trip = closet.trips.find((t) => t.id === id);

  if (!closet.loaded) return <Frame crumbs={["Outfits", "Trips"]} />;
  if (!trip)
    return (
      <Frame crumbs={["Outfits", { label: "Trips", to: `${BASE}/trips` }]}>
        <EmptyState icon="map" title="This trip is gone">
          It may have been deleted. Deleted trips stay in Settings → Trash for 30 days.
        </EmptyState>
      </Frame>
    );

  const list = packingList(trip, closet.outfits)
    .map((i) => closet.itemById.get(i))
    .filter((i): i is Item => !!i);
  const packed = list.filter((i) => trip.packed.includes(i.id)).length;
  const outfits = trip.outfitIds.map((o) => closet.outfitById.get(o)).filter((o): o is Outfit => !!o);
  const extras = trip.itemIds.map((i) => closet.itemById.get(i)).filter((i): i is Item => !!i);
  const byCategory = CATEGORIES.map((c) => ({ ...c, items: list.filter((i) => i.category === c.id) })).filter((g) => g.items.length);
  const togglePacked = (itemId: string) => void act.updateTrip(trip.id, { packed: trip.packed.includes(itemId) ? trip.packed.filter((x) => x !== itemId) : [...trip.packed, itemId] });
  const inWash = list.filter((i) => i.laundry !== "clean");

  const send = async () => {
    if (!addToList || !list.length) return;
    try {
      const r = await addToList({ items: list.map((i) => i.name), suggestedName: `Packing: ${trip.name}`, icon: "luggage" });
      if (!r) return;
      const msg = r.added ? `Added ${r.added} piece${r.added === 1 ? "" : "s"} to ${r.listName}${r.skipped ? ` (${r.skipped} already on it)` : ""}.` : `Everything is already on ${r.listName}.`;
      if (await dialog.confirm(msg, { confirmLabel: "Open list" })) r.open();
    } catch (e) {
      await dialog.confirm(e instanceof Error ? e.message : "Couldn't add to the list.", { confirmLabel: "OK" });
    }
  };
  const remove = async () => {
    if (await dialog.confirm(`Delete the trip ${trip.name}? It stays in Settings → Trash for 30 days.`, { confirmLabel: "Delete", danger: true })) {
      await act.deleteTrip(trip.id);
      navigate(`${BASE}/trips`);
    }
  };

  return (
    <Frame
      crumbs={["Outfits", { label: "Trips", to: `${BASE}/trips` }, trip.name]}
      title={trip.name}
      subtitle={tripDates(trip)}
      actions={
        <div className="of-head">
          {addToList && list.length > 0 && (
            <Button size="sm" variant="ghost" icon="checklist" onClick={() => void send()}>
              Send to Lists
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="pencil" onClick={() => setEditing(true)}>
            Edit
          </Button>
          <Button size="sm" variant="ghost" icon="trash" aria-label="Delete trip" title="Delete trip" onClick={() => void remove()} />
        </div>
      }
    >
      <section className="of-section">
        <h2 className="cx-label of-section__head">
          Outfits <span className="of-count">{outfits.length}</span>
          <button type="button" className="of-section__act" onClick={() => setChoosing("outfits")}>
            Choose
          </button>
        </h2>
        {outfits.length ? (
          <ul className="of-strip-grid">
            {outfits.map((o) => (
              <li key={o.id}>
                <button type="button" className="of-mini" onClick={() => navigate(`${BASE}/o/${o.id}`)}>
                  <OutfitPicture outfit={o} items={closet.itemById} />
                  <span>{o.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="of-hint">
            {nights(trip) + 1} {nights(trip) === 0 ? "day" : "days"}: pick an outfit or two for each.{" "}
            <button type="button" className="of-inline" onClick={() => setChoosing("outfits")}>
              Choose outfits
            </button>
          </p>
        )}
      </section>

      <section className="of-section">
        <h2 className="cx-label of-section__head">
          Packing list <span className="of-count">{list.length ? `${packed} of ${list.length} packed` : "empty"}</span>
          <button type="button" className="of-section__act" onClick={() => setChoosing("extras")}>
            Add pieces
          </button>
          {packed > 0 && (
            <button type="button" className="of-section__act" onClick={() => void act.updateTrip(trip.id, { packed: [] })}>
              Untick all
            </button>
          )}
        </h2>
        {list.length > 0 && (
          <div className="of-progress" role="progressbar" aria-valuemin={0} aria-valuemax={list.length} aria-valuenow={packed} aria-label="Packed">
            <span style={{ width: `${(packed / list.length) * 100}%` }} />
          </div>
        )}
        {inWash.length > 0 && (
          <p className="of-warn">
            <Icon name="repeat" size={14} />
            In the wash: {inWash.map((i) => i.name).join(", ")}.
          </p>
        )}
        {byCategory.map((g) => (
          <div key={g.id} className="of-pack">
            <h3 className="of-pack__head">{g.label}</h3>
            <ul>
              {g.items.map((i) => (
                <li key={i.id} className={trip.packed.includes(i.id) ? "is-packed" : ""}>
                  <Checkbox checked={trip.packed.includes(i.id)} onChange={() => togglePacked(i.id)} label={i.name} />
                  <ItemPhoto item={i} className="of-pack__photo" />
                  {extras.some((x) => x.id === i.id) && <span className="of-pack__extra">extra</span>}
                  <span className="of-pack__cat">{categoryLabel(i.category)}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {editing && <TripDialog onClose={() => setEditing(false)} trip={trip} />}
      {choosing === "outfits" && <OutfitChooser onClose={() => setChoosing(null)} selected={trip.outfitIds} onChange={(outfitIds) => void act.updateTrip(trip.id, { outfitIds })} />}
      {choosing === "extras" && <ExtrasChooser onClose={() => setChoosing(null)} selected={trip.itemIds} onChange={(itemIds) => void act.updateTrip(trip.id, { itemIds })} />}
    </Frame>
  );
}
