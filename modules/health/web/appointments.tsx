import { useEffect, useState } from "react";
import { formatClock, PageFrame, useDialog, useRouter } from "@cortex/core";
import { DateInput, dateLocale, Badge, Button, Icon, Input } from "@cortex/ui";
import type { Appointment, Doctor } from "../shared/types";
import { dayLabel, Empty, Field, Modal, NumberInput, SectionHead, Select } from "./components";
import { BASE, today, useAppointments, useDoctors, useWrite } from "./data";

/* Appointments (upcoming and past, also in Calendar) and the doctors you see. */

function DateTile({ date }: { date: string }) {
  const d = new Date(`${date}T12:00:00`);
  return (
    <span className="hl-datetile" aria-hidden>
      <span className="hl-datetile__m">{d.toLocaleDateString(dateLocale(), { month: "short" })}</span>
      <span className="hl-datetile__d">{d.getDate()}</span>
    </span>
  );
}

export function apptWhen(a: Appointment, t: string) {
  return `${dayLabel(a.date, t)}${a.time ? ` · ${formatClock(a.time)}` : ""}`;
}

export function AppointmentsPage() {
  const { search, navigate } = useRouter();
  const appts = useAppointments();
  const doctors = useDoctors();
  const [editing, setEditing] = useState<Appointment | "new" | null>(null);
  const [doc, setDoc] = useState<Doctor | "new" | null>(null);
  const [showPast, setShowPast] = useState(false);
  const t = today();
  const list = appts.data ?? [];
  const docs = doctors.data ?? [];
  const byDoc = new Map(docs.map((d) => [d.id, d]));
  const upcoming = list.filter((a) => a.date >= t && a.status === "scheduled");
  const past = list.filter((a) => !(a.date >= t && a.status === "scheduled")).reverse();

  // Calendar and search link here with ?open=<id>.
  const open = new URLSearchParams(search).get("open");
  useEffect(() => {
    if (!open || !appts.data) return;
    const a = appts.data.find((x) => x.id === open);
    if (a) setEditing(a);
    navigate(`${BASE}/appointments`, { replace: true });
  }, [open, appts.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const row = (a: Appointment) => {
    const d = a.doctorId ? byDoc.get(a.doctorId) : undefined;
    return (
      <li key={a.id}>
        <button type="button" className={`hl-appt${a.status === "cancelled" ? " is-cancelled" : ""}`} onClick={() => setEditing(a)}>
          <DateTile date={a.date} />
          <span className="hl-appt__text">
            <strong>{a.title}</strong>
            <span className="hl-muted">{[apptWhen(a, t), d?.name, a.location || d?.clinic].filter(Boolean).join(" · ")}</span>
          </span>
          {a.status !== "scheduled" && <Badge tone={a.status === "done" ? "positive" : "neutral"}>{a.status === "done" ? "Done" : "Cancelled"}</Badge>}
        </button>
      </li>
    );
  };

  return (
    <PageFrame
      crumbs={["Health", "Appointments"]}
      actions={
        <>
          <Button size="sm" variant="ghost" icon="user" onClick={() => setDoc("new")}>
            Add doctor
          </Button>
          <Button size="sm" variant="primary" icon="plus" onClick={() => setEditing("new")}>
            New appointment
          </Button>
        </>
      }
    >
      <div className="hl-root hl-split">
        <div>
          <SectionHead title="Upcoming" meta={upcoming.length ? String(upcoming.length) : undefined} />
          {appts.isSuccess && !upcoming.length ? (
            <Empty icon="stethoscope" title="Nothing booked" action={<Button icon="plus" onClick={() => setEditing("new")}>New appointment</Button>}>
              Appointments show in Calendar too, with the doctor and where to go.
            </Empty>
          ) : (
            <ul className="hl-appts">{upcoming.map(row)}</ul>
          )}
          {past.length > 0 && (
            <>
              <button type="button" className="hl-link hl-small hl-past-toggle" onClick={() => setShowPast((v) => !v)}>
                {showPast ? "Hide" : "Show"} {past.length} past
              </button>
              {showPast && <ul className="hl-appts is-past">{past.map(row)}</ul>}
            </>
          )}
        </div>
        <aside>
          <SectionHead title="Doctors" meta={docs.length ? String(docs.length) : undefined} action={<Button size="sm" variant="ghost" icon="plus" aria-label="Add doctor" onClick={() => setDoc("new")} />} />
          {docs.length ? (
            <ul className="hl-docs">
              {docs.map((d) => (
                <li key={d.id} className="hl-doc">
                  <button type="button" className="hl-doc__main" onClick={() => setDoc(d)}>
                    <span className="hl-doc__avatar" aria-hidden>
                      {d.name.replace(/^(dr\.?|doctor)\s+/i, "").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="hl-doc__text">
                      <strong>{d.name}</strong>
                      <span className="hl-muted">{[d.specialty, d.clinic].filter(Boolean).join(" · ") || "Doctor"}</span>
                    </span>
                  </button>
                  {(d.phone || d.email) && (
                    <span className="hl-doc__links">
                      {d.phone && (
                        <a href={`tel:${d.phone.replace(/[^\d+]/g, "")}`} className="hl-link">
                          {d.phone}
                        </a>
                      )}
                      {d.email && (
                        <a href={`mailto:${d.email}`} className="hl-link">
                          {d.email}
                        </a>
                      )}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="hl-muted hl-small">Keep your GP, dentist and specialists here with their contact details.</p>
          )}
        </aside>
      </div>
      {editing && <ApptDialog appt={editing === "new" ? undefined : editing} doctors={docs} onClose={() => setEditing(null)} onNewDoctor={() => setDoc("new")} />}
      {doc && <DoctorDialog doctor={doc === "new" ? undefined : doc} onClose={() => setDoc(null)} />}
    </PageFrame>
  );
}

function ApptDialog({ appt, doctors, onClose, onNewDoctor }: { appt?: Appointment; doctors: Doctor[]; onClose: () => void; onNewDoctor: () => void }) {
  const write = useWrite();
  const dialog = useDialog();
  const [title, setTitle] = useState(appt?.title ?? "");
  const [doctorId, setDoctorId] = useState(appt?.doctorId ?? "");
  const [date, setDate] = useState(appt?.date ?? today());
  const [time, setTime] = useState(appt?.time ?? "");
  const [duration, setDuration] = useState<number | null>(appt?.durationMin ?? null);
  const [location, setLocation] = useState(appt?.location ?? "");
  const [notes, setNotes] = useState(appt?.notes ?? "");
  const [status, setStatus] = useState<Appointment["status"]>(appt?.status ?? "scheduled");
  const [error, setError] = useState("");
  const save = async () => {
    if (!title.trim()) return setError("What's the appointment?");
    const body = { title: title.trim(), doctorId: doctorId || null, date, time: time || null, durationMin: duration, location, notes, status };
    try {
      if (appt) await write.run("PATCH", `/appointments/${appt.id}`, body, ["appointments"]);
      else await write.run("POST", "/appointments", body, ["appointments"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const remove = async () => {
    if (!appt || !(await dialog.confirm(`Delete “${appt.title}”?`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/appointments/${appt.id}`, undefined, ["appointments"]);
    onClose();
  };
  return (
    <Modal
      title={appt ? "Appointment" : "New appointment"}
      onClose={onClose}
      actions={
        <>
          {appt && (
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
        <Input label="What" autoFocus={!appt} placeholder="Check-up, blood test, dentist" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        <Field label="Doctor">
          <div className="hl-row hl-row--fill">
            <Select label="Doctor" value={doctorId} onChange={setDoctorId} options={[{ value: "", label: "None" }, ...doctors.map((d) => ({ value: d.id, label: d.name }))]} />
            <Button size="sm" variant="ghost" icon="plus" onClick={onNewDoctor}>
              New
            </Button>
          </div>
        </Field>
        <div className="hl-form__grid hl-form__grid--3">
          <Field label="Date">
            <DateInput className="hl-in" value={date} required onChange={(v) => v && setDate(v)} />
          </Field>
          <Field label="Time">
            <input type="time" className="hl-in" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field label="Minutes">
            <NumberInput value={duration} onChange={setDuration} label="Length in minutes" placeholder="—" max={1440} />
          </Field>
        </div>
        <Input label="Where" placeholder="Clinic, address or video call" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={500} />
        <Field label="Notes" hint="Questions to ask, what was said, follow-ups">
          <textarea className="hl-in hl-ta" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {appt && (
          <Field label="Status">
            <Select label="Status" value={status} onChange={(v) => setStatus(v as Appointment["status"])} options={[{ value: "scheduled", label: "Booked" }, { value: "done", label: "Done" }, { value: "cancelled", label: "Cancelled" }]} />
          </Field>
        )}
        {error && (
          <p className="hl-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

function DoctorDialog({ doctor, onClose }: { doctor?: Doctor; onClose: () => void }) {
  const write = useWrite();
  const dialog = useDialog();
  const [f, setF] = useState({ name: doctor?.name ?? "", specialty: doctor?.specialty ?? "", clinic: doctor?.clinic ?? "", phone: doctor?.phone ?? "", email: doctor?.email ?? "", address: doctor?.address ?? "", notes: doctor?.notes ?? "" });
  const [error, setError] = useState("");
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const save = async () => {
    if (!f.name.trim()) return setError("Add a name.");
    try {
      if (doctor) await write.run("PATCH", `/doctors/${doctor.id}`, { ...f, name: f.name.trim() }, ["doctors"]);
      else await write.run("POST", "/doctors", { ...f, name: f.name.trim() }, ["doctors"]);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save.");
    }
  };
  const remove = async () => {
    if (!doctor || !(await dialog.confirm(`Delete ${doctor.name}? Their appointments stay.`, { confirmLabel: "Delete", danger: true }))) return;
    await write.run("DELETE", `/doctors/${doctor.id}`, undefined, ["doctors"]);
    onClose();
  };
  return (
    <Modal
      title={doctor ? doctor.name : "Add doctor"}
      onClose={onClose}
      actions={
        <>
          {doctor && (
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
          <Input label="Name" autoFocus={!doctor} value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={200} />
          <Input label="Specialty" placeholder="GP, dentist" value={f.specialty} onChange={(e) => set({ specialty: e.target.value })} maxLength={200} />
          <Input label="Clinic" value={f.clinic} onChange={(e) => set({ clinic: e.target.value })} maxLength={200} />
          <Input label="Phone" type="tel" value={f.phone} onChange={(e) => set({ phone: e.target.value })} maxLength={60} />
          <Input label="Email" type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} maxLength={200} />
          <Input label="Address" value={f.address} onChange={(e) => set({ address: e.target.value })} maxLength={500} />
        </div>
        <Field label="Notes">
          <textarea className="hl-in hl-ta" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        {error && (
          <p className="hl-error" role="alert">
            <Icon name="x" size={12} /> {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
