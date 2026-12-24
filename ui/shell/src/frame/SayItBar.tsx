// Say it, see it (labs.sayit; state/sayItStore.ts): the command bar in its spoken mode. The words show as they are heard; under them,
// what Mini understood as one action, its filled-in parts as chips you can change (a wavy one is Mini's guess). Nothing runs until
// you say "do it", press Return or the button; an action that would send, delete or spend opens its review instead, and words for
// the Agent go to its message box as a draft. It wears the command bar's own shape (.palette) so it reads as the same bar.
// The Done line: for 10 minutes after a spoken plan ran, the bar says what it did and offers Undo for the steps that have a known
// reverse (state/sayItUndo.ts), naming the ones that can't be undone; saying "undo that" does the same, and so does ⌘Z (Ctrl+Z
// elsewhere) while that Undo shows, under Tab for the desk's key rule: never in an editable field (the bar's own chips included),
// the command bar, another dialog or menu, or an app frame, where ⌘Z is theirs.
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, Kbd, formatShortcut, isApplePlatform, useFocusScope, useExit, useLeaving } from "@mini/kit";
import { confirmLabel, gateLine, type SayPlan, type SaySlot } from "../state/sayIt";
import { changeSlot, closeSayIt, confirmSayIt, sayDone, sayFinal, sayNote, sayNow, sayOpen, sayPlan, sayUndo, sayUndoBusy, sayUndoReady, sayVoice, sayWords, talkAgain, undoSayIt } from "../state/sayItStore";
import { minutesLeft, sayUndoWords } from "../state/sayItUndo";
import { paletteOpen } from "../state/store";
import { deskTabUndoKey } from "./DeskTab";
import "./sayIt.css";

/** Something open that owns ⌘Z while it is up: a dialog or a menu. The spoken bar is one too, but the Done line lives in it. */
const OPEN_OVER = ".mini-dialog, [aria-modal='true'], [role='dialog']:not([inert]), [role='menu']:not([inert]), .mini-menu:not([inert])";

/**
 * Whether ⌘Z belongs to something else now: the command bar is open, another dialog or menu is up over the spoken bar, or the
 * keyboard is in an app frame or in an editable field (a chip of the bar's own included, where ⌘Z undoes typing).
 */
export function sayUndoBlocked(): boolean {
  if (paletteOpen.peek()) return true;
  if (typeof document === "undefined") return true;
  if ([...document.querySelectorAll(OPEN_OVER)].some((el) => !el.matches(".palette.si"))) return true;
  const a = document.activeElement as HTMLElement | null;
  if (!a) return false;
  if (a.closest("[contenteditable]:not([contenteditable='false'])")) return true;
  return a.tagName === "IFRAME" || a.tagName === "INPUT" || a.tagName === "TEXTAREA" || a.tagName === "SELECT" || a.isContentEditable;
}

const MAC = isApplePlatform();

const SLOT_NAME: Record<SaySlot["key"], string> = { app: "App", beside: "Where", minutes: "Length", command: "Command", action: "Action", text: "Words for the Agent" };

function Slot({ s }: { s: SaySlot }) {
  const name = `${SLOT_NAME[s.key]}${s.heard ? "" : ", Mini's guess"}`;
  if (!s.choices.length) {
    return (
      <input class="si-slot si-text" data-guess={s.heard ? undefined : "1"} aria-label={name} value={s.value} maxLength={400} spellcheck={false}
        onInput={(e) => changeSlot(s.key, (e.currentTarget as HTMLInputElement).value)} />
    );
  }
  return (
    <select class="si-slot" data-guess={s.heard ? undefined : "1"} aria-label={name} value={s.value} onChange={(e) => changeSlot(s.key, (e.currentTarget as HTMLSelectElement).value)}>
      {s.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
    </select>
  );
}

function Plan({ plan, final }: { plan: SayPlan; final: boolean }) {
  return (
    <section class="si-plan" data-final={final ? "1" : undefined} aria-labelledby="si-plan-h">
      <div class="si-h" id="si-plan-h">{final ? "Mini understood" : "Understanding as you speak…"}</div>
      <p class="si-sentence">
        {plan.parts.map((p, i) => ("text" in p ? <span key={i}>{p.text}</span> : <Slot key={`${i}-${p.slot.key}`} s={p.slot} />))}
      </p>
      {plan.note && <p class="si-note">{plan.note}</p>}
      <p class="si-gate" id="si-gate" data-gate={plan.gate}>
        {plan.gate !== "run" && <Icon name="shield" size={12} />}
        {gateLine(plan)}
      </p>
    </section>
  );
}

/** What the last spoken plan did, and its Undo while the ten minutes last. */
function DoneLine() {
  const done = sayDone.value;
  const offer = sayUndo.value;
  const busy = sayUndoBusy.value;
  const offered = !!offer?.ok;
  // ⌘Z while Undo shows (Tab for the desk's rule, frame/DeskTab.tsx `deskTabUndoKey`): one press, one Undo; then it is used up.
  useEffect(() => {
    if (!offered) return;
    const down = (e: KeyboardEvent) => {
      if (!deskTabUndoKey(e, MAC, sayUndoReady(), sayUndoBlocked())) return;
      e.preventDefault();
      e.stopPropagation();
      void undoSayIt();
    };
    window.addEventListener("keydown", down, true);
    return () => window.removeEventListener("keydown", down, true);
  }, [offered]);
  if (!done || !offer) return null;
  const left = minutesLeft(done, sayNow());
  return (
    <section class="si-done" aria-label="What Say it did last">
      <p class="si-done-line"><Icon name="check" size={12} /> Done: {done.said}.</p>
      {offer.ok ? (
        <div class="si-done-undo">
          <Button size="sm" icon="undo" disabled={busy} describedBy="si-undo-what" onClick={() => void undoSayIt()}>{busy ? "Undoing…" : "Undo"}</Button>
          <span class="si-note" id="si-undo-what">{sayUndoWords(offer)}. Say “undo that” or press <Kbd>{formatShortcut("Mod+Z")}</Kbd>, for {left} more minute{left === 1 ? "" : "s"}.</span>
        </div>
      ) : null}
      {(offer.ok ? offer.cant : [offer.why]).map((line) => <p key={line} class="si-note">{line}.</p>)}
    </section>
  );
}

export function SayItBar() {
  const box = useRef<HTMLDivElement>(null);
  useExit(box);
  const scrim = useLeaving<HTMLDivElement>();
  // Focus starts on the words, not on a button, so Return confirms the plan rather than pressing Cancel or Talk again.
  useFocusScope(box, { onEscape: () => closeSayIt("Closed. Nothing ran."), trap: true, autofocus: true, first: ".si-words", restore: true });
  const v = sayVoice.value;
  const plan = sayPlan.value;
  const final = sayFinal.value;
  const note = sayNote.value;
  const shown = (v.listening ? v.words : "") || sayWords.value;
  const status = v.error ? v.error
    : v.listening ? (v.engine === "server" && !v.words ? "Listening… your words appear when you stop." : "Listening…")
      : v.phase === "starting" ? "Starting Voice…"
        : final ? "Say “do it”, change a part, or press Talk again." : "Press Talk again and say a command.";

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const t = e.target as HTMLElement | null;
    if (t?.tagName === "SELECT" || t?.tagName === "BUTTON") return;
    e.preventDefault();
    confirmSayIt();
  };

  return (
    <>
      <div ref={scrim} class="pal-scrim" aria-hidden="true" onClick={() => closeSayIt()} />
      <div ref={box} class="palette si" role="dialog" aria-modal="true" aria-label="Say a command" aria-describedby="si-status" onKeyDown={onKey as never}>
        <div class="pal-head si-head">
          <span class="si-mic" data-on={v.listening ? "1" : undefined} aria-hidden="true"><Icon name="mic" size={16} /></span>
          <p class="si-words" tabIndex={-1} data-empty={shown ? undefined : "1"}>{shown ? `“${shown}”` : "Say a command…"}</p>
        </div>
        <div class="si-body">
          <p class="si-status" id="si-status" role="status" aria-live="polite" data-error={v.error ? "1" : undefined}>{status}</p>
          <DoneLine />
          {plan && <Plan plan={plan} final={final} />}
          {note && <p class="si-miss" role="status">{note}</p>}
        </div>
        <div class="si-actions">
          <Button kind="primary" disabled={!plan || !final} describedBy={plan ? "si-gate" : undefined} onClick={() => confirmSayIt()}>{plan ? confirmLabel(plan) : "Do it"}</Button>
          <Button icon="mic" disabled={v.listening} onClick={() => talkAgain()}>Talk again</Button>
          <Button onClick={() => closeSayIt("Closed. Nothing ran.")}>Cancel</Button>
          <span class="si-keys muted"><Kbd>{formatShortcut("Enter")}</Kbd> do it · <Kbd>esc</Kbd> cancel</span>
        </div>
        <p class="si-foot muted">Matched on this device against Mini's own commands. Speech is heard the way Voice already hears it.</p>
      </div>
    </>
  );
}

/** Mounted with the other overlays; shows only while the spoken mode is open. */
export function SayItMount() {
  return sayOpen.value ? <SayItBar /> : null;
}
