import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Icon, Input, Kbd, Modal, usePhone } from "@cortex/ui";
import { MAX_TEXT } from "../shared/types";
import { useDestinations, type Destination, type PickOption } from "./destinations";
import { fileCapture } from "./file";
import { useCapture } from "./provider";
import { isApple, shortcutLabel } from "./shortcut";

/*
 * The capture box: a sheet on phones, a dialog on desktop. Save puts the
 * text in the inbox; Send to files it straight away. Closing with text in
 * the box saves it to the inbox, so nothing typed is ever lost.
 */

interface PickState {
  title: string;
  options: PickOption[];
  resolve: (v: string | null) => void;
}

export function CaptureBox({ open, onClose }: { open: boolean; onClose: () => void }) {
  const cap = useCapture();
  const phone = usePhone();
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<Destination["id"] | null>(null);
  const [picking, setPicking] = useState<PickState | null>(null);
  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    if (!open) return;
    setText("");
    setError("");
    setBusy(null);
    setPicking(null);
  }, [open]);

  const pick = useCallback((title: string, options: PickOption[]) => new Promise<string | null>((resolve) => setPicking({ title, options, resolve })), []);
  const dests = useDestinations(text, pick);

  const trimmed = text.trim();
  const tooLong = text.length > MAX_TEXT;
  const canSave = !!trimmed && !tooLong;

  const save = () => {
    if (!canSave || !cap) return;
    cap.save(text);
    setText("");
    onClose();
  };
  // Closing (scrim, Escape, drag, the close button) keeps what was typed.
  const close = () => {
    if (picking) {
      picking.resolve(null);
      setPicking(null);
    }
    if (textRef.current.trim() && !tooLong && cap) cap.save(textRef.current);
    setText("");
    onClose();
  };

  const send = async (d: Destination) => {
    if (!canSave || busy) return;
    setBusy(d.id);
    setError("");
    // Sent straight from the box: it never reached the inbox, so nothing to mark.
    const r = await fileCapture(() => d.run(text), async () => undefined);
    setBusy(null);
    setPicking(null);
    if (r.ok) {
      setText("");
      onClose();
      cap?.toast({ text: `Added to ${r.label}`, open: r.open });
    } else if (!("cancelled" in r)) setError(r.error);
  };

  const offline = !cap?.online;

  return (
    <Modal
      open={open}
      onClose={close}
      title={picking ? picking.title : "Capture"}
      size="md"
      className="cp-box"
      footer={
        picking ? (
          <Button
            variant="secondary"
            icon="chevron-left"
            onClick={() => {
              picking.resolve(null);
              setPicking(null);
            }}
          >
            Back
          </Button>
        ) : (
          <>
            {!phone && (
              <span className="cp-box__keys">
                <Kbd>{isApple() ? "⌘" : "Ctrl"}+Enter</Kbd> saves
              </span>
            )}
            <Button variant="primary" disabled={!canSave} onClick={save}>
              Save
            </Button>
          </>
        )
      }
    >
      {picking ? (
        <Picker
          state={picking}
          onPick={(v) => {
            setPicking(null);
            picking.resolve(v);
          }}
        />
      ) : (
        <div className="cp-box__body">
          <textarea
            className="cx-textarea cp-box__text"
            value={text}
            autoFocus
            data-autofocus=""
            rows={phone ? 4 : 5}
            placeholder="A thought, a note, a link"
            aria-label="Capture"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                save();
              }
            }}
          />
          {tooLong && <p className="cp-box__error">Captures hold up to 20,000 characters.</p>}
          {error && <p className="cp-box__error" role="alert">{error}</p>}
          {dests.length > 0 && (
            <div className="cp-send" role="group" aria-label="Send to">
              <span className="cp-send__label">Send to</span>
              <div className="cp-send__row">
                {dests.map((d) => (
                  <Button key={d.id} variant="secondary" size="sm" icon={d.icon} disabled={!canSave || offline || !!busy} onClick={() => void send(d)}>
                    {busy === d.id ? "Sending…" : d.label}
                  </Button>
                ))}
              </div>
              {offline && <span className="cp-send__hint">Needs a connection. Save keeps it on this device.</span>}
            </div>
          )}
          {!phone && <p className="cp-box__hint">Open from anywhere with {shortcutLabel()}.</p>}
        </div>
      )}
    </Modal>
  );
}

function Picker({ state, onPick }: { state: PickState; onPick: (v: string) => void }) {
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
