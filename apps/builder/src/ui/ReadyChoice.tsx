// Start: what a press on a starter asks when that starter is a finished app (docs/design/builder-ready.md). It opens under the
// starters, in place: use the app as it is, or put its words in the box to describe a version of one's own.
import { Button, Icon, IconButton, settle, SETTLE_SM } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { type ReadyApp, readyById } from "../core/ready";
import { Glyph } from "./AppFace";
import "./ReadyChoice.css";

export const CHOICE_ID = "bd-ready-choice";

export interface ReadyChoiceProps {
  ready: ReadyApp;
  busy: boolean;
  onUse: () => void;
  /** Opens it in the list of all of them, to try and to make one's own first. */
  onTry: () => void;
  onDescribe: () => void;
  onClose: () => void;
}

export function ReadyChoice({ ready, busy, onUse, onTry, onDescribe, onClose }: ReadyChoiceProps) {
  const root = useRef<HTMLElement>(null);
  // The next step has the keyboard, for the first starter and for another one picked while this is open.
  useLayoutEffect(() => {
    if (!root.current) return;
    settle(root.current, SETTLE_SM);
    root.current.querySelector<HTMLElement>(".bd-ready-acts .btn")?.focus({ preventScroll: true });
    root.current.scrollIntoView?.({ block: "nearest" });
  }, [ready.id]);
  return (
    <section ref={root} id={CHOICE_ID} class="bd-ready" aria-labelledby="bd-ready-h"
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div class="bd-ready-head">
        <Glyph name={ready.icon} />
        <h3 id="bd-ready-h">{ready.name}</h3>
        <span class="muted small">Ready to use</span>
        <IconButton icon="x" size={14} label="Close" onClick={onClose} />
      </div>
      <ul class="bd-ready-has">
        {ready.has.map((has) => <li key={has}><Icon name="check" size={14} /><span>{has}</span></li>)}
      </ul>
      <div class="bd-ready-acts">
        <Button kind="primary" onClick={onUse} disabled={busy}>{busy ? "Opening" : "Use this app"}</Button>
        <Button onClick={onTry} disabled={busy}>Try it first</Button>
        <Button onClick={onDescribe} disabled={busy}>Describe my own version</Button>
        <span class="muted small">Opens at once. You can change it afterwards.</span>
      </div>
    </section>
  );
}

/** Which starter's choice is open. A starter that is no finished app, or a Builder that cannot open one, fills the box as before. */
export function useReadyChoice(use: ((id: string) => Promise<void>) | undefined, fill: (text: string) => void, look: (id: string) => void) {
  const [picked, setPicked] = useState<{ id: string; text: string; from: HTMLElement; chip: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const here = useRef(true);
  useEffect(() => () => { here.current = false; }, []);
  const ready = use && picked ? readyById(picked.id) : undefined;
  const close = () => { const from = picked?.from; setPicked(null); from?.focus?.({ preventScroll: true }); };
  return {
    fromChip: picked?.chip === true,
    press: (id: string | undefined, text: string, from: HTMLElement, chip = false) => {
      if (!use || !id || !readyById(id)) { setPicked(null); fill(text); return; }
      if (picked?.id === id) { close(); return; }
      setPicked({ id, text, from, chip });
    },
    aria: (id: string) => (use ? { "aria-expanded": ready?.id === id, ...(ready?.id === id ? { "aria-controls": CHOICE_ID } : {}) } : {}),
    open: ready && picked && use ? {
      ready, busy, onClose: close,
      onTry: () => { setPicked(null); look(ready.id); },
      onDescribe: () => { setPicked(null); fill(picked.text); },
      onUse: () => {
        setBusy(true);
        void use(ready.id).finally(() => { if (here.current) setBusy(false); });
      },
    } satisfies ReadyChoiceProps : undefined,
  };
}
