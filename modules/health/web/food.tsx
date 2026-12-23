import { useEffect, useMemo, useState } from "react";
import { PageFrame, useRouter } from "@cortex/core";
import { dateLocale, BarChart, Button, Checkbox, Icon, Input, Segmented } from "@cortex/ui";
import { addDays, entryTotals, MEALS, type FoodHit, type MealEntry, type MealId } from "../shared/types";
import { dayLabel, Field, formatKcal, Modal, NumberInput, Ring, SectionHead } from "./components";
import { BASE, today, useFoods, useFoodSearch, useMeals, useMealTotals, usePrefs, useRecentFoods, useWrite } from "./data";

/*
 * Food: a day's log by meal against a calorie target (Settings → Health),
 * macros when you track them, and the last seven days. Add by quick entry,
 * from your saved and recent foods, or from Open Food Facts.
 */

const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "short" });

function MacroBar({ label, value, target, unit = "g" }: { label: string; value: number; target: number | null; unit?: string }) {
  const pct = target ? Math.min(100, (value / target) * 100) : 0;
  return (
    <div className="hl-macro">
      <div className="hl-macro__head">
        <span className="cx-label">{label}</span>
        <span className="hl-macro__val">
          {value}
          {target ? <span className="hl-muted"> / {target}</span> : null} {unit}
        </span>
      </div>
      <div className="hl-macro__track">{target ? <span className={value > target ? "is-over" : ""} style={{ width: `${pct}%` }} /> : null}</div>
    </div>
  );
}

export function FoodPage() {
  const { search, navigate } = useRouter();
  const t = today();
  const date = new URLSearchParams(search).get("date") ?? t;
  const setDate = (d: string) => navigate(`${BASE}/food${d === t ? "" : `?date=${d}`}`, { replace: true });
  const { prefs } = usePrefs();
  const meals = useMeals(date);
  const week = useMealTotals(addDays(date, -6), date);
  const [adding, setAdding] = useState<{ meal: MealId; entry?: MealEntry } | null>(null);
  const list = meals.data ?? [];
  const totals = entryTotals(list);
  const target = prefs.kcalTarget;
  const left = target - totals.kcal;
  const weekDays = week.data ?? [];
  const logged = weekDays.filter((d) => d.kcal > 0);
  const avg = logged.length ? Math.round(logged.reduce((n, d) => n + d.kcal, 0) / logged.length) : 0;

  return (
    <PageFrame
      crumbs={["Health", "Food"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setAdding({ meal: defaultMeal() })}>
          Add food
        </Button>
      }
    >
      <div className="hl-root">
        <div className="hl-daynav">
          <Button size="sm" variant="ghost" icon="chevron-left" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))} />
          <span className="hl-daynav__label">{dayLabel(date, t)}</span>
          <Button size="sm" variant="ghost" icon="chevron-right" aria-label="Next day" disabled={date >= t} onClick={() => setDate(addDays(date, 1))} />
          {date !== t && (
            <Button size="sm" variant="ghost" onClick={() => setDate(t)}>
              Today
            </Button>
          )}
        </div>

        <section className="hl-foodsum">
          <Ring value={target ? totals.kcal / target : 0} size={168} stroke={9} tone={left < 0 ? "negative" : "accent"} label={`${totals.kcal} of ${target} kcal`}>
            <span className="hl-foodsum__big">{formatKcal(Math.abs(left))}</span>
            <span className="hl-foodsum__sub">{left < 0 ? "kcal over" : "kcal left"}</span>
          </Ring>
          <div className="hl-foodsum__side">
            <div className="hl-foodsum__figs">
              <div>
                <span className="cx-label">Eaten</span>
                <strong>{formatKcal(totals.kcal)}</strong>
              </div>
              <div>
                <span className="cx-label">Target</span>
                <strong>{formatKcal(target)}</strong>
              </div>
              <div>
                <span className="cx-label">7-day average</span>
                <strong>{avg ? formatKcal(avg) : "—"}</strong>
              </div>
            </div>
            <div className="hl-macros">
              <MacroBar label="Protein" value={totals.protein} target={prefs.proteinTarget} />
              <MacroBar label="Carbs" value={totals.carbs} target={prefs.carbsTarget} />
              <MacroBar label="Fat" value={totals.fat} target={prefs.fatTarget} />
            </div>
          </div>
        </section>

        <div className="hl-food__cols">
          <div className="hl-meals">
            {MEALS.map((m) => {
              const items = list.filter((e) => e.meal === m.id);
              const sum = entryTotals(items).kcal;
              return (
                <section key={m.id} className="hl-meal">
                  <header className="hl-meal__head">
                    <h3>{m.label}</h3>
                    <span className="hl-muted">{sum ? `${formatKcal(sum)} kcal` : ""}</span>
                    <Button size="sm" variant="ghost" icon="plus" aria-label={`Add to ${m.label.toLowerCase()}`} onClick={() => setAdding({ meal: m.id })} />
                  </header>
                  {items.length ? (
                    <ul className="hl-meal__list">
                      {items.map((e) => (
                        <li key={e.id}>
                          <button type="button" onClick={() => setAdding({ meal: e.meal, entry: e })}>
                            <span className="hl-meal__name">
                              {e.name}
                              {e.servings !== 1 && <span className="hl-muted"> × {e.servings}</span>}
                            </span>
                            <span className="hl-meal__macros hl-muted">{[e.protein ? `P ${Math.round(e.protein * e.servings)}` : "", e.carbs ? `C ${Math.round(e.carbs * e.servings)}` : "", e.fat ? `F ${Math.round(e.fat * e.servings)}` : ""].filter(Boolean).join(" · ")}</span>
                            <span className="hl-meal__kcal">{formatKcal(e.kcal * e.servings)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <button type="button" className="hl-meal__empty" onClick={() => setAdding({ meal: m.id })}>
                      Add {m.label.toLowerCase()}
                    </button>
                  )}
                </section>
              );
            })}
          </div>
          <section className="hl-chartcard">
            <SectionHead title="Last 7 days" meta={`Target ${formatKcal(target)} kcal`} />
            <BarChart bars={weekDays.map((d) => ({ key: d.date, label: shortDay(d.date), value: d.kcal, highlight: d.date === date }))} format={(v) => formatKcal(v)} formatTick={(v) => formatKcal(v)} height={200} label="Calories per day (kcal)" />
            <table className="cx-sr">
              <caption>Calories per day</caption>
              <tbody>
                {weekDays.map((d) => (
                  <tr key={d.date}>
                    <th>{d.date}</th>
                    <td>{d.kcal} kcal</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="hl-weeklist">
              {weekDays
                .slice()
                .reverse()
                .map((d) => (
                  <li key={d.date}>
                    <button type="button" className={d.date === date ? "is-on" : ""} onClick={() => setDate(d.date)}>
                      <span>{dayLabel(d.date, t)}</span>
                      <span className={d.kcal > target ? "hl-over" : ""}>{d.kcal ? `${formatKcal(d.kcal)} kcal` : "—"}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        </div>
      </div>
      {adding && <AddFoodDialog date={date} meal={adding.meal} entry={adding.entry} onClose={() => setAdding(null)} />}
    </PageFrame>
  );
}

/** The meal that fits the time of day. */
function defaultMeal(): MealId {
  const h = new Date().getHours();
  return h < 11 ? "breakfast" : h < 15 ? "lunch" : h < 21 ? "dinner" : "snack";
}

interface FormState {
  name: string;
  kcal: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  servings: number | null;
  foodId: string | null;
  serving: string;
  brand: string;
}

const EMPTY: FormState = { name: "", kcal: null, protein: null, carbs: null, fat: null, servings: 1, foodId: null, serving: "", brand: "" };

export function AddFoodDialog({ date, meal: initialMeal, entry, onClose }: { date: string; meal: MealId; entry?: MealEntry; onClose: () => void }) {
  const write = useWrite();
  const [tab, setTab] = useState(entry ? "quick" : "mine");
  const [meal, setMeal] = useState<MealId>(initialMeal);
  const [f, setF] = useState<FormState>(entry ? { ...EMPTY, ...entry, servings: entry.servings } : EMPTY);
  const [save, setSave] = useState(false);
  const [error, setError] = useState("");
  const set = (p: Partial<FormState>) => setF({ ...f, ...p });

  const submit = async () => {
    if (!f.name.trim()) return setError("What did you eat?");
    if (f.kcal === null) return setError("How many calories?");
    setError("");
    try {
      let foodId = f.foodId;
      if (save && !foodId) {
        const food = await write.run<{ id: string }>("POST", "/foods", { name: f.name.trim(), brand: f.brand, serving: f.serving, kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat }, ["foods"]);
        foodId = food.id;
      }
      const body = { date, meal, name: f.name.trim(), kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat, servings: f.servings || 1, foodId };
      if (entry) await write.run("PATCH", `/meals/${entry.id}`, body, ["meals"]);
      else await write.run("POST", "/meals", body, ["meals", "foods"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const remove = async () => {
    if (!entry) return;
    await write.run("DELETE", `/meals/${entry.id}`, undefined, ["meals"]);
    onClose();
  };
  const choose = (p: Partial<FormState>) => {
    setF({ ...EMPTY, ...p });
    setTab("quick");
  };

  return (
    <Modal
      title={entry ? "Edit food" : `Add to ${MEALS.find((m) => m.id === meal)?.label.toLowerCase()}`}
      onClose={onClose}
      wide
      className="hl-addfood"
      actions={
        tab === "quick" ? (
          <>
            {entry && (
              <Button variant="ghost" icon="trash" className="hl-modal__left" onClick={remove}>
                Delete
              </Button>
            )}
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" disabled={write.busy} onClick={submit}>
              {entry ? "Save" : "Add"}
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="hl-addfood__bar">
        {!entry && (
          <Segmented
            size="sm"
            aria-label="Add from"
            value={tab}
            onChange={setTab}
            options={[
              { value: "mine", label: "My foods" },
              { value: "search", label: "Search" },
              { value: "quick", label: "Quick add" },
            ]}
          />
        )}
        <Segmented size="sm" aria-label="Meal" value={meal} onChange={(v) => setMeal(v as MealId)} options={MEALS.map((m) => ({ value: m.id, label: m.label }))} />
      </div>
      {tab === "mine" && <MyFoods onPick={choose} />}
      {tab === "search" && <FoodSearch onPick={choose} />}
      {tab === "quick" && (
        <form
          className="hl-form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Input label="Food" autoFocus={!f.name} value={f.name} onChange={(e) => set({ name: e.target.value, foodId: null })} placeholder="Porridge with banana" maxLength={200} />
          {f.serving && <p className="hl-muted hl-small">Per serving: {f.serving}</p>}
          <div className="hl-form__grid hl-form__grid--5">
            <Field label="Calories">
              <NumberInput value={f.kcal} onChange={(v) => set({ kcal: v })} label="Calories" suffix="kcal" max={50000} decimals />
            </Field>
            <Field label="Protein">
              <NumberInput value={f.protein} onChange={(v) => set({ protein: v })} label="Protein" suffix="g" placeholder="—" decimals />
            </Field>
            <Field label="Carbs">
              <NumberInput value={f.carbs} onChange={(v) => set({ carbs: v })} label="Carbs" suffix="g" placeholder="—" decimals />
            </Field>
            <Field label="Fat">
              <NumberInput value={f.fat} onChange={(v) => set({ fat: v })} label="Fat" suffix="g" placeholder="—" decimals />
            </Field>
            <Field label="Servings">
              <NumberInput value={f.servings} onChange={(v) => set({ servings: v })} label="Servings" step={0.5} decimals stepper min={0} max={100} />
            </Field>
          </div>
          {f.kcal !== null && (f.servings ?? 1) !== 1 && <p className="hl-muted hl-small">Total {formatKcal(f.kcal * (f.servings ?? 1))} kcal</p>}
          {!entry && !f.foodId && <Checkbox checked={save} onChange={setSave} label="Save to my foods" />}
          {error && (
            <p className="hl-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </Modal>
  );
}

function MyFoods({ onPick }: { onPick: (p: Partial<FormState>) => void }) {
  const foods = useFoods();
  const recent = useRecentFoods();
  const [q, setQ] = useState("");
  const words = q.trim().toLowerCase();
  const saved = (foods.data ?? []).filter((x) => !words || x.name.toLowerCase().includes(words)).sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
  const savedNames = new Set((foods.data ?? []).map((x) => x.name.toLowerCase()));
  const rec = (recent.data ?? []).filter((x) => !x.foodId && !savedNames.has(x.name.toLowerCase()) && (!words || x.name.toLowerCase().includes(words)));
  return (
    <div className="hl-foodpick">
      <Input icon="search" autoFocus placeholder="Filter your foods" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter your foods" />
      {!saved.length && !rec.length ? (
        <p className="hl-muted hl-foodpick__none">{foods.isPending ? "Loading…" : words ? "Nothing matches." : "Foods you save or log show here. Use Quick add or Search to start."}</p>
      ) : (
        <ul className="hl-foodpick__list">
          {saved.map((x) => (
            <li key={x.id}>
              <button type="button" onClick={() => onPick({ name: x.name, kcal: x.kcal, protein: x.protein, carbs: x.carbs, fat: x.fat, foodId: x.id, serving: x.serving, brand: x.brand })}>
                <Icon name="bookmark" size={14} />
                <span className="hl-foodpick__name">
                  {x.name}
                  <span className="hl-muted">{[x.brand, x.serving].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="hl-foodpick__kcal">{formatKcal(x.kcal)} kcal</span>
              </button>
            </li>
          ))}
          {rec.map((x) => (
            <li key={`r-${x.name}`}>
              <button type="button" onClick={() => onPick({ name: x.name, kcal: x.kcal, protein: x.protein, carbs: x.carbs, fat: x.fat })}>
                <Icon name="clock" size={14} />
                <span className="hl-foodpick__name">
                  {x.name}
                  <span className="hl-muted">Recent</span>
                </span>
                <span className="hl-foodpick__kcal">{formatKcal(x.kcal)} kcal</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FoodSearch({ onPick }: { onPick: (p: Partial<FormState>) => void }) {
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTerm(q.trim()), 400);
    return () => clearTimeout(t);
  }, [q]);
  const r = useFoodSearch(term);
  const pick = (h: FoodHit, perServing: boolean) => {
    const k = perServing && h.servingGrams ? h.servingGrams / 100 : 1;
    const r1 = (v: number | null) => (v === null ? null : Math.round(v * k * 10) / 10);
    onPick({ name: h.brand ? `${h.name} (${h.brand})` : h.name, kcal: Math.round(h.per100.kcal * k), protein: r1(h.per100.protein), carbs: r1(h.per100.carbs), fat: r1(h.per100.fat), serving: perServing && h.servingGrams ? h.serving : "100 g", brand: h.brand });
  };
  const results = useMemo(() => r.data ?? [], [r.data]);
  return (
    <div className="hl-foodpick">
      <Input icon="search" autoFocus placeholder="Search foods and products" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search foods" />
      {r.isError ? (
        <p className="hl-error">{r.error instanceof Error ? r.error.message : "Search failed."}</p>
      ) : term.length < 2 ? (
        <p className="hl-muted hl-foodpick__none">Search millions of products by name or brand.</p>
      ) : r.isFetching && !results.length ? (
        <p className="hl-muted hl-foodpick__none">Searching…</p>
      ) : !results.length ? (
        <p className="hl-muted hl-foodpick__none">Nothing found. Try fewer words, or use Quick add.</p>
      ) : (
        <ul className="hl-foodpick__list">
          {results.map((h) => (
            <li key={h.code} className="hl-foodpick__hit">
              <span className="hl-foodpick__name">
                {h.name}
                <span className="hl-muted">{[h.brand, `${formatKcal(h.per100.kcal)} kcal / 100 g`, h.per100.protein !== null ? `P ${h.per100.protein} g` : ""].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="hl-foodpick__btns">
                <Button size="sm" onClick={() => pick(h, false)}>
                  100 g
                </Button>
                {h.servingGrams && (
                  <Button size="sm" onClick={() => pick(h, true)} title={h.serving}>
                    Serving · {formatKcal((h.per100.kcal * h.servingGrams) / 100)}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="hl-credit">Food data from Open Food Facts (open database, ODbL)</p>
    </div>
  );
}
