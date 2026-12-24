// Widgets on the lock screen (AK9): what state/lockWidgets.ts kept, drawn at the level the locked audience allows. Text nodes only;
// a bar stands where something private was. Nothing here is a button: a locked Mini has no working widget actions. A press on a
// widget says so once per burst of presses (flow VOI-16): "Locked: unlock Mini to open anything here." in a note on the lock
// screen itself, since the shell's own toasts are under it and inert.
import { useEffect } from "preact/hooks";
import { Icon, localKeys, useTicks } from "@mini/kit";
import type { RedactedWidget } from "@mini/types";
import { audienceContext } from "../state/audience";
import { LOCKED_NOTE_MS, LOCKED_PRESS_TEXT, clearLockedPress, lockFeed, lockLines, lockedPressNote, pressLockedWidget, scrubLockFeed, viewLockWidget, type LockWidget } from "../state/lockWidgets";
import "./lockWidgets.css";

function Body({ out }: { out: RedactedWidget }) {
  if (out.level === "glance") return out.glance?.text ? <div class="lw-glance" data-tint={out.glance.tint}>{localKeys(out.glance.text)}</div> : null;
  const d = out.data;
  if (!d) return null;
  const lines = lockLines(d);
  const count = typeof d.count === "number" ? d.count : undefined;
  return (
    <div class="lw-lines">
      {lines.length > 0
        ? lines.map((l) => (l.text !== undefined ? <div class="lw-line">{l.text}</div> : <div class="lw-bar" aria-hidden="true" />))
        : <div class="lw-bar" aria-hidden="true" />}
      {d.redacted === true && <div class="lw-note">{count !== undefined ? `${count} ${count === 1 ? "item" : "items"}, hidden while locked` : "Hidden while locked"}</div>}
    </div>
  );
}

function Card({ w }: { w: LockWidget }) {
  useTicks(w.endsAt === undefined ? [] : [w.endsAt]);
  const out = viewLockWidget(w, audienceContext.value);
  if (out.level === "hidden") return null;
  return (
    <section class="lw" aria-label={w.title}>
      <header class="lw-h">{w.icon ? <Icon name={w.icon} size={13} /> : <Icon name="box" size={13} />}<span>{w.title}</span></header>
      <Body out={out} />
    </section>
  );
}

/** The note a press raises; it goes after `LOCKED_NOTE_MS`. A live region, so it is read out too. */
function PressNote() {
  const at = lockedPressNote.value;
  useEffect(() => {
    if (!at) return;
    const t = setTimeout(() => { if (lockedPressNote.peek() === at) clearLockedPress(); }, LOCKED_NOTE_MS);
    return () => clearTimeout(t);
  }, [at]);
  return <div class="lw-toast" role="status" aria-live="polite" data-testid="lock-press-note">{at ? LOCKED_PRESS_TEXT : ""}</div>;
}

export function LockWidgets() {
  // The raw data of anything that may not show in full leaves memory as the lock screen comes up; a note left from an earlier
  // lock does not come back with it.
  useEffect(() => { scrubLockFeed(audienceContext.peek()); clearLockedPress(); return clearLockedPress; }, []);
  const list = Object.values(lockFeed.value);
  if (!list.length) return null;
  return (
    <>
      <div class="lw-row" role="group" aria-label="Widgets" data-testid="lock-widgets" onPointerDown={(e) => { if ((e.target as Element).closest(".lw")) pressLockedWidget(); }}>
        {list.map((w) => <Card key={w.key} w={w} />)}
      </div>
      <PressNote />
    </>
  );
}
