import { useState } from "react";
import { formatClock, PageFrame, useDialog } from "@cortex/core";
import { Badge, Button, Icon, Input, Toggle } from "@cortex/ui";
import { addDays, describeSchedule, scheduledOn, WEEKDAYS_SHORT, weekday, type DoseLog, type Medication } from "../shared/types";
import { Empty, Field, Modal, SectionHead, WeekdayPicker } from "./components";
import { today, useDoses, useMeds, usePrefs, useWrite } from "./data";

/*
 * Medication: what's due today (take or skip each dose), every medication
 * with its schedule, the last two weeks at a glance and 30-day adherence.
 * Doses also show in Calendar, where ticking one marks it taken.
 */

export interface Due {
  med: Medication;
  time: string;
  dose: DoseLog | undefined;
}

/** Scheduled doses on a day, by time. */
export function dosesDue(meds: Medication[], doses: DoseLog[], date: string): Due[] {
  const out: Due[] = [];
  for (const m of meds) if (scheduledOn(m, date)) for (const t of m.times) out.push({ med: m, time: t, dose: doses.find((d) => d.medId === m.id && d.date === date && d.time === t) });
  return out.sort((a, b) => a.time.localeCompare(b.time) || a.med.name.localeCompare(b.med.name));
}

/** When tracking began: the earliest of added, start date and first logged dose (people backfill). */
export function trackedFrom(m: Medication, doses: DoseLog[]): string {
  let from = m.createdAt.slice(0, 10);
  if (m.startDate && m.startDate < from) from = m.startDate;
  for (const x of doses) if (x.medId === m.id && x.date < from) from = x.date;
  return from;
}

/** Taken ÷ scheduled over the last `days` days (today counts only for doses already logged). */
export function adherence(m: Medication, doses: DoseLog[], t: string, days = 30): number | null {
  let due = 0;
  let taken = 0;
  const from = trackedFrom(m, doses);
  for (let i = days - 1; i >= 0; i--) {
    const d = addDays(t, -i);
    if (d < from || !scheduledOn(m, d)) continue;
    for (const time of m.times) {
      const log = doses.find((x) => x.medId === m.id && x.date === d && x.time === time);
      if (d === t && !log) continue;
      due++;
      if (log?.status === "taken") taken++;
    }
  }
  return due ? taken / due : null;
}

export function useMarkDose() {
  const write = useWrite();
  return (medId: string, date: string, time: string | null, status: "taken" | "skipped" | null) => write.run("POST", `/meds/${medId}/doses`, { date, time, status }, ["doses"]);
}

export function DoseRow({ d, date }: { d: Due; date: string }) {
  const mark = useMarkDose();
  const st = d.dose?.status;
  return (
    <li className={`hl-dose${st ? ` is-${st}` : ""}`}>
      <span className="hl-dose__time">{formatClock(d.time)}</span>
      <span className="hl-dose__name">
        <strong>{d.med.name}</strong>
        {d.med.dose && <span className="hl-muted">{d.med.dose}</span>}
      </span>
      <span className="hl-dose__btns">
        <button type="button" className={`hl-dose__btn${st === "skipped" ? " is-on" : ""}`} aria-pressed={st === "skipped"} onClick={() => void mark(d.med.id, date, d.time, st === "skipped" ? null : "skipped")}>
          Skip
        </button>
        <button type="button" className={`hl-dose__btn hl-dose__btn--take${st === "taken" ? " is-on" : ""}`} aria-pressed={st === "taken"} onClick={() => void mark(d.med.id, date, d.time, st === "taken" ? null : "taken")}>
          <Icon name="check" size={14} />
          {st === "taken" ? "Taken" : "Take"}
        </button>
      </span>
    </li>
  );
}

export function MedsPage() {
  const meds = useMeds();
  const t = today();
  const doses = useDoses(addDays(t, -29), t);
  const mark = useMarkDose();
  const [editing, setEditing] = useState<Medication | "new" | null>(null);
  const [showPast, setShowPast] = useState(false);
  const all = meds.data ?? [];
  const log = doses.data ?? [];
  const due = dosesDue(all, log, t);
  const prn = all.filter((m) => m.active && m.asNeeded);
  const active = all.filter((m) => m.active);
  const past = all.filter((m) => !m.active);
  const done = due.filter((d) => d.dose).length;

  return (
    <PageFrame
      crumbs={["Health", "Medication"]}
      actions={
        <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing("new")}>
          Add medication
        </Button>
      }
    >
      <div className="hl-root hl-narrow">
        {meds.isSuccess && !all.length ? (
          <Empty icon="pill" title="No medication" action={<Button variant="primary" icon="plus" onClick={() => setEditing("new")}>Add medication</Button>}>
            Add what you take with its dose and times. Tick doses off here, on Home or in Calendar, and see how regularly you take them.
          </Empty>
        ) : (
          <>
            <section className="hl-today-doses">
              <SectionHead title="Today" meta={due.length ? `${done} of ${due.length} done` : undefined} />
              {due.length ? (
                <ul className="hl-doses">
                  {due.map((d) => (
                    <DoseRow key={`${d.med.id}-${d.time}`} d={d} date={t} />
                  ))}
                </ul>
              ) : (
                <p className="hl-muted hl-small">Nothing scheduled today.</p>
              )}
              {prn.length > 0 && (
                <ul className="hl-doses hl-doses--prn">
                  {prn.map((m) => {
                    const n = log.filter((x) => x.medId === m.id && x.date === t && x.status === "taken").length;
                    return (
                      <li key={m.id} className="hl-dose">
                        <span className="hl-dose__time hl-muted">As needed</span>
                        <span className="hl-dose__name">
                          <strong>{m.name}</strong>
                          <span className="hl-muted">{[m.dose, n ? `${n} today` : ""].filter(Boolean).join(" · ")}</span>
                        </span>
                        <span className="hl-dose__btns">
                          <button type="button" className="hl-dose__btn hl-dose__btn--take" onClick={() => void mark(m.id, t, null, "taken")}>
                            <Icon name="plus" size={14} />
                            Log dose
                          </button>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section>
              <SectionHead title="Medications" meta={`${active.length} active`} />
              <ul className="hl-medlist">
                {active.map((m) => (
                  <MedCard key={m.id} m={m} doses={log} t={t} onEdit={() => setEditing(m)} />
                ))}
              </ul>
              {past.length > 0 && (
                <>
                  <button type="button" className="hl-link hl-small hl-past-toggle" onClick={() => setShowPast((v) => !v)}>
                    {showPast ? "Hide" : "Show"} {past.length} stopped
                  </button>
                  {showPast && (
                    <ul className="hl-medlist is-past">
                      {past.map((m) => (
                        <MedCard key={m.id} m={m} doses={log} t={t} onEdit={() => setEditing(m)} />
                      ))}
                    </ul>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
      {editing && <MedDialog med={editing === "new" ? undefined : editing} onClose={() => setEditing(null)} />}
    </PageFrame>
  );
}

function MedCard({ m, doses, t, onEdit }: { m: Medication; doses: DoseLog[]; t: string; onEdit: () => void }) {
  const a = m.asNeeded ? null : adherence(m, doses, t);
  const days = Array.from({ length: 14 }, (_, i) => addDays(t, i - 13));
  const from = trackedFrom(m, doses);
  return (
    <li className="hl-medcard">
      <button type="button" className="hl-medcard__main" onClick={onEdit}>
        <span className="hl-medcard__icon" aria-hidden>
          <Icon name="pill" size={16} />
        </span>
        <span className="hl-medcard__text">
          <strong>
            {m.name}
            {m.dose && <span className="hl-muted"> {m.dose}</span>}
          </strong>
          <span className="hl-muted">{describeSchedule(m, formatClock)}</span>
          {m.endDate && <span className="hl-muted hl-small">Until {new Date(`${m.endDate}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</span>}
        </span>
        {a !== null && (
          <span className="hl-medcard__adh" title="Doses taken in the last 30 days">
            <strong>{Math.round(a * 100)}%</strong>
            <span className="cx-label">30 days</span>
          </span>
        )}
        {!m.active && <Badge>Stopped</Badge>}
      </button>
      {!m.asNeeded && m.active && (
        <div className="hl-medcard__strip" aria-label="Last 14 days">
          {days.map((d) => {
            const sched = d >= from && scheduledOn(m, d) ? m.times.length : 0;
            const taken = doses.filter((x) => x.medId === m.id && x.date === d && x.status === "taken").length;
            const skipped = doses.filter((x) => x.medId === m.id && x.date === d && x.status === "skipped").length;
            const cls = !sched ? "is-off" : taken >= sched ? "is-full" : taken > 0 ? "is-part" : skipped ? "is-skip" : d === t ? "is-today" : "is-miss";
            return <span key={d} className={`hl-medcard__day ${cls}`} title={`${WEEKDAYS_SHORT[weekday(d)]} ${d.slice(8)}: ${sched ? `${taken} of ${sched} taken` : "not scheduled"}`} />;
          })}
        </div>
      )}
    </li>
  );
}

function MedDialog({ med, onClose }: { med?: Medication; onClose: () => void }) {
  const write = useWrite();
  const dialog = useDialog();
  const { prefs } = usePrefs();
  const [name, setName] = useState(med?.name ?? "");
  const [dose, setDose] = useState(med?.dose ?? "");
  const [notes, setNotes] = useState(med?.notes ?? "");
  const [asNeeded, setAsNeeded] = useState(med?.asNeeded ?? false);
  const [times, setTimes] = useState<string[]>(med?.times ?? ["08:00"]);
  const [days, setDays] = useState<number[]>(med?.days ?? []);
  const [startDate, setStart] = useState(med?.startDate ?? "");
  const [endDate, setEnd] = useState(med?.endDate ?? "");
  const [active, setActive] = useState(med?.active ?? true);
  const [error, setError] = useState("");
  const save = async () => {
    if (!name.trim()) return setError("Name the medication.");
    if (!asNeeded && !times.length) return setError("Add at least one time, or choose As needed.");
    if (startDate && endDate && endDate < startDate) return setError("The end date is before the start.");
    const body = { name: name.trim(), dose: dose.trim(), notes, asNeeded, times: asNeeded ? [] : times, days: days.length === 7 ? [] : days, startDate: startDate || null, endDate: endDate || null, active };
    try {
      if (med) await write.run("PATCH", `/meds/${med.id}`, body, ["meds", "doses"]);
      else await write.run("POST", "/meds", body, ["meds"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const remove = async () => {
    if (!med || !(await dialog.confirm(`Delete ${med.name} and its dose history? To keep the history, switch it off instead.`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/meds/${med.id}`, undefined, ["meds", "doses"]);
    onClose();
  };
  return (
    <Modal
      title={med ? "Edit medication" : "Add medication"}
      onClose={onClose}
      actions={
        <>
          {med && (
            <Button variant="ghost" icon="trash" className="hl-modal__left" onClick={remove}>
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={write.busy} onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <form
        className="hl-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="hl-form__grid">
          <Input label="Name" autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={200} />
          <Input label="Dose" placeholder="10 mg, 1 tablet" value={dose} onChange={(e) => setDose(e.target.value)} maxLength={100} />
        </div>
        <Toggle checked={asNeeded} onChange={setAsNeeded} label="As needed (no schedule)" />
        {!asNeeded && (
          <>
            <Field label="Times">
              <div className="hl-times">
                {times.map((t, i) => (
                  <span key={i} className="hl-times__item">
                    <input type="time" className="hl-in" value={t} onChange={(e) => e.target.value && setTimes(times.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Time ${i + 1}`} />
                    <Button size="sm" variant="ghost" icon="x" aria-label={`Remove time ${i + 1}`} disabled={times.length === 1} onClick={() => setTimes(times.filter((_, j) => j !== i))} />
                  </span>
                ))}
                <Button size="sm" variant="ghost" icon="plus" disabled={times.length >= 12} onClick={() => setTimes([...times, times.length ? nextTime(times[times.length - 1]) : "08:00"])}>
                  Add time
                </Button>
              </div>
            </Field>
            <Field label="Days" hint={days.length && days.length < 7 ? undefined : "Every day"}>
              <WeekdayPicker value={days.length ? days : [0, 1, 2, 3, 4, 5, 6]} onChange={(d) => setDays(d.length === 7 ? [] : d)} weekStart={prefs.weekStart} label="Days" />
            </Field>
          </>
        )}
        <div className="hl-form__grid">
          <Field label="Start (optional)">
            <input type="date" className="hl-in" value={startDate} onChange={(e) => setStart(e.target.value)} />
          </Field>
          <Field label="End (optional)">
            <input type="date" className="hl-in" value={endDate} onChange={(e) => setEnd(e.target.value)} />
          </Field>
        </div>
        <Field label="Notes">
          <textarea className="hl-in hl-ta" rows={2} value={notes} placeholder="With food, prescribed by…" onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {med && <Toggle checked={active} onChange={setActive} label="Currently taking" />}
        {error && (
          <p className="hl-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

/** Twelve hours after `t` (08:00 → 20:00), or the next hour if that wraps. */
function nextTime(t: string): string {
  const h = Number(t.slice(0, 2));
  const n = h + 12 < 24 ? h + 12 : (h + 1) % 24;
  return `${String(n).padStart(2, "0")}:${t.slice(3)}`;
}
