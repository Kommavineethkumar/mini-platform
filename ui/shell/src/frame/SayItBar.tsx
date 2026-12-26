// Spoken commands (state/sayItStore.ts): the command bar in its spoken mode. The words show as they are heard, with the parts Mini
// understood marked, and can be put right by typing; under them, what Mini understood: each step, its parts as fields you can change (a
// wavy one is Mini's guess), what is still missing, or two or three readings to pick from. A plain opening runs after a beat with
// "Wait" on screen; the rest waits for "do it", Return or the button. A step that deletes, sends or shares puts its own question here,
// which only a press answers; words for the Agent go to its message box as a draft. It wears the command bar's own shape (.palette).
// The Done line: for 10 minutes after a spoken plan ran, the bar says what it did and offers Undo for the steps that have a known
// reverse (state/sayItUndo.ts), naming the ones that can't be undone; saying "undo that" does the same, and so does ⌘Z (Ctrl+Z
// elsewhere) while that Undo shows, under Tab for the desk's key rule: never in an editable field (the bar's own fields included),
// the command bar, another dialog or menu, or an app frame, where ⌘Z is theirs.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Kbd, formatShortcut, isApplePlatform, useFocusScope, useExit, useLeaving } from "@mini/kit";
import { confirmLabel, gateLine, missingOf, sentence, type SayPlan, type SaySlot } from "../state/sayIt";
import { examplesFrom } from "../state/sayItRead";
import {
  BEAT_MS, changeSlot, closeSayIt, confirmSayIt, dropStep, leaveCheck, pickChoice, pressCheck, sayAt, sayBeat, sayBusy, sayCatalog, sayCheck, sayChoices, sayDone, sayFinal, sayHelp, sayNote,
  sayNow, sayOpen, sayPlan, sayPlans, sayTyped, sayUndo, sayUndoBusy, sayUndoReady, sayVoice, sayWords, showHelp, stopBeat, doneTalking, talkAgain, undoSayIt,
} from "../state/sayItStore";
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

const SLOT_NAME: Readonly<Record<string, string>> = { app: "App", beside: "Where", minutes: "Length", command: "Command", action: "Action", page: "Page", text: "Words for the Agent" };

function Slot({ s, need }: { s: SaySlot; need?: boolean }) {
  const field = s.field;
  const name = `${field?.label ?? SLOT_NAME[s.key] ?? "Part"}${need ? ", still needed" : s.heard || !s.value ? "" : ", Mini's guess"}`;
  // Leaving it where it usually opens is no guess.
  const guess = !s.heard && s.value ? "1" : undefined;
  if (s.choices.length || field?.kind === "one" || field?.kind === "yesno") {
    return (
      <select class="si-slot" data-guess={guess} data-need={need ? "1" : undefined} aria-label={name} value={s.value} onChange={(e) => changeSlot(s.key, (e.currentTarget as HTMLSelectElement).value)}>
        {field && (!s.value || !field.required) && <option value="">{field.required ? "Choose…" : "Leave out"}</option>}
        {s.choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
    );
  }
  const type = field?.kind === "day" ? "date" : field?.kind === "clock" ? "time" : field?.kind === "moment" ? "datetime-local" : field?.kind === "number" ? "number" : "text";
  return (
    <input class="si-slot si-text" data-guess={guess} data-need={need ? "1" : undefined} type={type} aria-label={name} aria-required={field?.required ? "true" : undefined} value={s.value}
      {...(type === "text" ? { maxLength: s.key === "text" ? 400 : 2000, spellcheck: false } : {})} {...(type === "number" ? { min: field?.min, max: field?.max, step: field?.whole ? 1 : "any" } : {})}
      placeholder={field?.kind === "thing" ? "Say or type which one" : undefined}
      onInput={(e) => changeSlot(s.key, (e.currentTarget as HTMLInputElement).value)} />
  );
}

const KIND_ICON: Readonly<Record<SayPlan["kind"], string>> = { open: "grid", page: "gear", focus: "clock", command: "zap", action: "zap", agent: "agent" };

function Plan({ plan, final }: { plan: SayPlan; final: boolean }) {
  const missing = final ? missingOf(plan) : [];
  const more = final && !plan.form ? plan.more ?? [] : [];
  return (
    <section class="si-plan" data-final={final ? "1" : undefined} data-kind={plan.kind} aria-labelledby="si-plan-h">
      <div class="si-h" id="si-plan-h">{final ? "Mini understood" : "Understanding as you speak…"}</div>
      <div class="si-sentence">
        <span class="si-kind" aria-hidden="true"><Icon name={KIND_ICON[plan.kind]} size={14} /></span>
        {plan.parts.map((p, i) => ("text" in p ? <span key={i}>{p.text}</span> : <Slot key={`${i}-${p.slot.key}`} s={p.slot} />))}
      </div>
      {!!plan.fields?.length && (
        <div class="si-fields">
          {plan.fields.map((f) => (
            <div key={f.key} class="si-field">
              <span class="si-label" aria-hidden="true">{f.field?.label}</span>
              <Slot s={f} need={missing.includes(f)} />
            </div>
          ))}
        </div>
      )}
      {more.length > 0 && (
        <select class="si-more" aria-label="Add a detail" value="" onChange={(e) => { const v = (e.currentTarget as HTMLSelectElement).value; if (v) changeSlot(`in:${v}`, more.find((m) => m.key === v)?.kind === "yesno" ? "true" : ""); }}>
          <option value="">Add a detail…</option>
          {more.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
        </select>
      )}
      {plan.note && <p class="si-note">{plan.note}</p>}
      <p class="si-gate" id="si-gate" data-gate={missing.length && !plan.form ? "need" : plan.gate}>
        {plan.gate !== "run" && !missing.length && <Icon name="shield" size={12} />}
        {final && sayBeat.value !== null ? "Opens in a moment. Say “cancel” or press Wait to stop it." : gateLine(plan)}
      </p>
    </section>
  );
}

/** Several steps from one sentence: what ran, the one up now, and the ones after it, each of which can be left out. */
function Steps({ plans, at, busy }: { plans: readonly SayPlan[]; at: number; busy: boolean }) {
  return (
    <ol class="si-steps" aria-label={`${plans.length} steps`}>
      {plans.map((p, i) => (
        <li key={`${i}-${sentence(p)}`} class="si-step" data-state={i < at ? "done" : i === at ? "now" : "next"} aria-current={i === at ? "step" : undefined}>
          <span class="si-n" aria-hidden="true">{i < at ? <Icon name="check" size={12} /> : i + 1}</span>
          <span class="si-step-t">{sentence(p)}{i < at ? <span class="sr-only">, done</span> : i === at && busy ? <span class="si-note"> Running…</span> : null}</span>
          {p.gate === "review" && i >= at && <span class="si-asks"><Icon name="shield" size={11} /> Asks first</span>}
          {i >= at && !busy && <IconButton icon="x" label={`Leave out: ${sentence(p)}`} onClick={() => dropStep(i)} />}
        </li>
      ))}
    </ol>
  );
}

/** Two or three things the words may mean. */
function Choices({ list }: { list: readonly SayPlan[] }) {
  return (
    <section class="si-choices" aria-labelledby="si-which">
      <h2 class="si-h" id="si-which">Which one?</h2>
      {list.map((p, i) => (
        <button key={p.args.action ?? i} type="button" class="si-choice" onClick={() => pickChoice(i)}>
          <span class="si-n" aria-hidden="true">{i + 1}</span>
          <span class="si-step-t">{sentence(p)}</span>
          {p.gate === "review" && <span class="si-asks"><Icon name="shield" size={11} /> Asks first</span>}
        </button>
      ))}
      <p class="si-note">Say “the second one”, or press it.</p>
    </section>
  );
}

/** The question for something that deletes, sends or shares: what, to whom, with what. Only its button goes ahead. */
function Check() {
  const c = sayCheck.value;
  const box = useRef<HTMLElement>(null);
  // Focus goes to the question, not to its button: a Return meant for the plan is no answer to it.
  useEffect(() => { box.current?.focus({ preventScroll: false }); }, [c]);
  if (!c) return null;
  const at = sayAt.value, all = sayPlans.value.length;
  return (
    <section ref={box} class="si-check" data-risk={c.risk.kind} tabIndex={-1} aria-labelledby="si-check-h" aria-describedby="si-check-why">
      <div class="si-check-top"><Icon name="shield" size={16} /><span>Check before it happens{all > 1 ? `, step ${at + 1} of ${all}` : ""}</span></div>
      <h2 class="si-check-h" id="si-check-h">{c.title}</h2>
      <dl class="si-lines">
        {c.app && <div class="si-line"><dt>In</dt><dd>{c.app}</dd></div>}
        {c.lines.map((l) => <div key={l.label} class="si-line" data-who={l.who ? "1" : undefined}><dt>{l.label}</dt><dd>{l.value}</dd></div>)}
      </dl>
      <p class="si-note" id="si-check-why">{c.risk.why} Nothing has happened yet, and Mini does not take a spoken yes for this.</p>
    </section>
  );
}

function Help() {
  const list = examplesFrom(sayCatalog());
  return (
    <section class="si-help" aria-labelledby="si-help-h">
      <h2 class="si-h" id="si-help-h">Things you can say</h2>
      <div class="si-examples">
        {list.map((e) => <button key={e} type="button" class="si-example" onClick={() => sayTyped(e)}>{e}</button>)}
      </div>
      <p class="si-note">Any app's own actions work too: say what you want done, then the name or the words for it.</p>
    </section>
  );
}

/** The words as heard, with the parts Mini used marked. */
export function markedWords(words: string, plans: readonly SayPlan[]): ComponentChildren[] {
  const parts = plans.flatMap((p) => [
    ...(p.fields ?? []).filter((f) => f.value && f.heard).map((f) => f.label),
    ...p.parts.flatMap((x) => ("slot" in x && (x.slot.key === "app" || x.slot.key === "page") ? [x.slot.label] : [])),
  ]).filter((x) => x.length > 1).sort((a, b) => b.length - a.length);
  if (!parts.length) return [words];
  const re = new RegExp(`(${parts.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return words.split(re).map((t, i) => (i % 2 ? <mark key={i} class="si-mark">{t}</mark> : t));
}

/** The words: as heard, or a field to put them right or to type a command instead. */
function Words({ shown, live }: { shown: string; live: boolean }) {
  const [edit, setEdit] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (edit !== null) { field.current?.focus(); field.current?.select(); } }, [edit !== null]);
  if (edit !== null) {
    const done = () => { setEdit(null); sayTyped(edit); };
    return (
      <form class="si-edit" onSubmit={(e) => { e.preventDefault(); done(); }}>
        <input ref={field} aria-label="Command" placeholder="Type a command" value={edit} maxLength={400} onInput={(e) => setEdit((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setEdit(null); } else if (e.key === "Enter") e.stopPropagation(); }} />
        <Button size="sm" onClick={done} disabled={!edit.trim()}>Use these words</Button>
      </form>
    );
  }
  return (
    <>
      <p class="si-words" tabIndex={-1} data-empty={shown ? undefined : "1"}>{shown ? <>“{live ? shown : markedWords(shown, sayPlans.value)}”</> : "Say a command…"}</p>
      {!sayCheck.value && !sayBusy.value && <IconButton icon="edit" label={shown ? "Edit what was heard" : "Type it instead"} onClick={() => { stopBeat(); setEdit(shown); }} />}
    </>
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
    <section class="si-done" aria-label="What the last spoken command did">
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
  const plan = sayPlan.value, plans = sayPlans.value, at = sayAt.value;
  const final = sayFinal.value, choices = sayChoices.value, check = sayCheck.value, busy = sayBusy.value, beat = sayBeat.value;
  const note = sayNote.value;
  const live = v.listening && !!v.words && !final;
  const shown = (v.listening ? v.words : "") || sayWords.value;
  const need = plan && final && !plan.form ? missingOf(plan)[0] : undefined;
  const idle = !shown && !plan && !v.error && !sayHelp.value;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  // A recording is turned into words after you stop; said again when that takes a while.
  const [slow, setSlow] = useState(false);
  useEffect(() => { setSlow(false); if (!v.working && v.phase !== "starting") return; const t = setTimeout(() => setSlow(true), 5000); return () => clearTimeout(t); }, [v.working, v.phase]);
  const status = v.error ? (offline ? "You are offline, and Voice may need the internet to hear. You can type the command instead." : v.error)
    : check ? `Press “${check.risk.yes}” to go ahead, or say “cancel”.`
      : busy ? "Working…"
        : v.working ? (slow ? "Still working out the words. You can type them instead." : "Working out the words…")
          : choices.length ? "Mini heard more than one thing you may mean."
            : need ? "Say the missing part, or type it."
              : v.phase === "starting" ? (slow ? "Voice is taking a while to start. You can type the command instead." : "Starting Voice…")
                : final ? (beat !== null ? "Opening…" : "Say “do it”, change a part, or say something else.")
                  : v.listening ? (v.engine === "server" && !v.words ? "Listening… your words appear when you stop." : "Listening…")
                    : "Press Talk again and say a command.";

  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter" || e.isComposing || e.repeat) return;
    const t = e.target as HTMLElement | null;
    if (t?.tagName === "SELECT" || t?.tagName === "BUTTON" || sayCheck.peek()) return;
    e.preventDefault();
    // Still talking and nothing settled to confirm: Return says that was all of it.
    if (v.listening && !(plan && final)) { doneTalking(); return; }
    confirmSayIt();
  };

  return (
    <>
      <div ref={scrim} class="pal-scrim" aria-hidden="true" onClick={() => closeSayIt()} />
      <div ref={box} class="palette si" role="dialog" aria-modal="true" aria-label="Say a command" aria-describedby="si-status" onKeyDown={onKey as never}>
        <div class="pal-head si-head">
          <span class="si-mic" data-on={v.listening ? "1" : undefined} data-work={v.working ? "1" : undefined} data-error={v.error ? "1" : undefined} aria-hidden="true"><Icon name="mic" size={16} /></span>
          <Words shown={shown} live={live} />
        </div>
        <div class="si-body">
          <p class="si-status" id="si-status" role="status" aria-live="polite" data-error={v.error ? "1" : undefined}>{status}</p>
          {v.error && !offline && !!v.steps?.length && <ol class="si-fix">{v.steps.map((x) => <li key={x}>{x}</li>)}</ol>}
          {note && <p class="si-miss" role="status">{note}</p>}
          {check ? <Check /> : <>
            {plans.length > 1 && <Steps plans={plans} at={at} busy={busy} />}
            {choices.length ? <Choices list={choices} /> : plan && !busy && <Plan plan={plan} final={final} />}
          </>}
          {(sayHelp.value || idle || (!!v.error && !plan)) && <Help />}
          {!check && !busy && <DoneLine />}
        </div>
        <div class="si-actions">
          {check ? <>
            <Button kind="danger" describedBy="si-check-why" onClick={() => pressCheck()}>{check.risk.yes}</Button>
            <Button onClick={() => leaveCheck()}>Back</Button>
          </> : <>
            <Button kind="primary" disabled={!plan || !final || !!choices.length || !!need || busy} describedBy={plan ? "si-gate" : undefined} onClick={() => confirmSayIt()}>
              {beat !== null && <span class="si-beat" aria-hidden="true" style={{ animationDuration: `${BEAT_MS}ms` }} />}
              {plan && !choices.length ? (plans.length > 1 && at === 0 && plan.gate === "run" ? `Do all ${plans.length}` : beat !== null ? "Open now" : confirmLabel(plan)) : "Do it"}
            </Button>
            {beat !== null ? <Button onClick={() => stopBeat()}>Wait</Button> : v.listening ? <Button icon="check" onClick={() => doneTalking()}>Done talking</Button> : <Button icon="mic" disabled={busy} onClick={() => talkAgain()}>Talk again</Button>}
          </>}
          <Button kind="ghost" onClick={() => closeSayIt(at > 0 ? "Closed. The other steps did not run." : "Closed. Nothing ran.")}>Cancel</Button>
          {!check && !sayHelp.value && !idle && <Button kind="ghost" onClick={() => showHelp()}>What can I say?</Button>}
          {!check && <span class="si-keys muted"><Kbd>{formatShortcut("Enter")}</Kbd> do it · <Kbd>esc</Kbd> cancel</span>}
        </div>
        <p class="si-foot muted">Your words are matched on this device. Speech is heard the way Voice is set up.</p>
      </div>
    </>
  );
}

/** Mounted with the other overlays; shows only while the spoken mode is open. */
export function SayItMount() {
  return sayOpen.value ? <SayItBar /> : null;
}
