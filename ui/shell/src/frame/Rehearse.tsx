// Rehearsal (lab `labs.rehearse`, off by default; rules in state/rehearse.ts): a getting-started list where every step can
// be seen done before you try it, on your own screen.
//
// A chip at the foot of the sidebar carries a ring that fills as steps are done ("Getting started, 2 of 5"). Pressing it
// opens the list beside it. Point at a step, or move to it with the keyboard, and Mini rehearses it: a ghost hand walks
// from the step to the real control (the Agent's button, the edge of the pane in front), and see-through ghosts of the
// result stand exactly where the real thing will land: the second pane inside your panes, the command bar where ⌘K opens
// it, with the keys pressed above it. The ghosts are drawn in the theme's own tokens, so they look like your Mini, under
// any pack, and a pack may restyle them (part `ghost`). Leave the step and the ghost fades; nothing has changed. The card
// beside the list does it for real. Steps tick themselves when you do the real thing, however you did it, so the list
// never asks you to mark anything; a done step offers the faster way next time and can still be rehearsed.
//
// A theme pack's `welcome` block (a company's pack published through the portal included) titles the list and picks and
// orders the steps from Mini's own catalogue; it cannot add a step. Reduced motion shows the ghosts still, with no hand and
// no loop. The hand and ghosts are decoration (aria-hidden): the list says in words what the rehearsal shows. The list and
// the ghosts hold occlusion while open, so native pages step aside for them; the chip is part of the sidebar and holds none.
import { effect as effectOf, signal } from "@preact/signals";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { MiniEvent } from "@mini/types";
import { Icon, Portal, SPRINGS, formatShortcut, reducedMotion, springAnimator, useOverlayHold, useExit } from "@mini/kit";
import { announce } from "../state/announce";
import { columns } from "../state/layout";
import { labRehearse } from "../state/labSignals";
import { quickStyleOpen, toggleQuickStyle } from "../state/quickStyle";
import { accentPref } from "../state/appearance";
import { applyArrangement } from "../state/savedLayouts";
import { openOnStage } from "../state/stageMode";
import { packById, themePackPref } from "../state/themePack";
import { agentApp, eventTaps, layout, navigate, paletteOpen, themePref, toggleAgentPanel } from "../state/store";
import {
  STEPS, listFor, markDone, nextStep, progress, readMemory, rehearsalFor, rehearsalWords, writeMemory,
  type Box, type Rehearsal, type RehearseMemory, type Scene, type StepId,
} from "../state/rehearse";
import "./rehearse.css";

const storage = (): Storage | null => { try { return typeof localStorage === "undefined" ? null : localStorage; } catch { return null; } };

/** What this device remembers: the steps done, and whether the list was put away. */
export const rehearseMemory = signal<RehearseMemory>(readMemory(storage()));
/** The list is open (the chip, or the palette's "Getting started"). */
export const rehearseOpen = signal(false);

function remember(next: RehearseMemory): void {
  if (next === rehearseMemory.peek()) return;
  rehearseMemory.value = next;
  writeMemory(storage(), next);
}

/** The list as the chosen pack says, else Mini's own. Read each render, so a pack change retitles it at once. */
const currentList = () => listFor(packById(themePackPref.value)?.welcome);

/** Tick a step done (once); say so, and say when the whole list is done. */
export function completeStep(id: StepId): void {
  const before = rehearseMemory.peek();
  if (before.done.includes(id)) return;
  const next = markDone(before, id);
  remember(next);
  if (!labRehearse.peek()) return;
  const list = currentList();
  if (!list.steps.includes(id)) return;
  const left = list.steps.filter((s) => !next.done.includes(s)).length;
  announce(left ? `${STEPS[id].title}: done. ${left} to go.` : `${STEPS[id].title}: done. ${list.title} is all done.`, { key: "rehearse" });
}

/** The palette's "Getting started": bring the list back, even after it was put away. */
export function openRehearsal(): void {
  if (!labRehearse.value) { announce("“Getting started list” is off. Turn it on in Settings › Advanced › Labs."); return; }
  if (rehearseMemory.peek().hidden) remember({ ...rehearseMemory.peek(), hidden: false });
  requestAnimationFrame(() => { rehearseOpen.value = true; });
}

// ---- Steps that tick themselves -------------------------------------------------------------------------------------

let watching: (() => void)[] = [];
/** Watch for the real things the steps ask for. Idempotent; each watcher ignores what was already so when it started. */
export function wireRehearsal(): void {
  if (watching.length) return;
  const watch = <T,>(read: () => T, done: (now: T, first: T) => boolean, id: StepId) => {
    let first: T | undefined;
    let seen = false;
    const stop = effectOf(() => {
      const now = read();
      if (!seen) { seen = true; first = now; return; }
      if (done(now, first as T)) completeStep(id);
    });
    watching.push(stop);
  };
  watch(() => paletteOpen.value, (open) => open, "palette");
  watch(() => (columns(layout.value).length >= 2 || layout.value.mode >= 2), (two) => two, "split");
  watch(() => `${themePref.value}|${accentPref.value}|${themePackPref.value ?? ""}`, (now, first) => now !== first, "look");
  watch(() => { const ag = agentApp.value; return !!ag && layout.value.items.some((i) => i.appId === ag.id); }, (open) => open, "agent");
  const tap = (ev: MiniEvent) => {
    // A lab turned on or off (a core lab, or one that lives in an app's settings), other than this one.
    if (ev.type === "settings.changed") {
      const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
      if (keys.some((k) => typeof k === "string" && k.startsWith("labs.") && k !== "labs.rehearse")) completeStep("labs");
    } else if (ev.type === "app.settings" && ev.settings && typeof ev.settings === "object") {
      if (Object.keys(ev.settings as Record<string, unknown>).some((k) => /^labs[A-Z]/.test(k))) completeStep("labs");
    }
  };
  eventTaps.add(tap);
  watching.push(() => eventTaps.delete(tap));
}

/** Stop watching (the lab was turned off): no listeners stay behind and nothing more is ticked or stored. */
export function unwireRehearsal(): void {
  for (const stop of watching) stop();
  watching = [];
}

/** Test hook: stop watching, forget memory in this window and close the list. */
export function resetRehearsalForTest(): void {
  unwireRehearsal();
  rehearseMemory.value = readMemory(storage());
  rehearseOpen.value = false;
}

// ---- The chip ---------------------------------------------------------------------------------------------------------

/** A ring that fills with the share done. */
function Ring({ value, size = 14 }: { value: number; size?: number }) {
  const r = (size - 2.5) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg class="rh-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true" data-full={value >= 1 ? "" : undefined}>
      <circle cx={size / 2} cy={size / 2} r={r} class="rh-ring-track" />
      <circle cx={size / 2} cy={size / 2} r={r} class="rh-ring-fill" style={{ strokeDasharray: `${c}`, strokeDashoffset: `${c * (1 - Math.max(0, Math.min(1, value)))}` }} />
    </svg>
  );
}

/** The chip at the foot of the sidebar. Nothing when the lab is off or the list was put away. */
export function RehearseChip({ rail }: { rail?: boolean }) {
  if (!labRehearse.value) return null;
  const mem = rehearseMemory.value;
  if (mem.hidden) return null;
  const list = currentList();
  const done = list.steps.filter((s) => mem.done.includes(s)).length;
  const all = done === list.steps.length;
  const label = all ? `${list.title}: all done` : `${list.title}, ${done} of ${list.steps.length}`;
  return (
    <button type="button" class="sb-scope rh-chip" data-rehearse-chip="" aria-haspopup="dialog" aria-expanded={rehearseOpen.value} aria-label={label} title={label}
      onClick={() => { rehearseOpen.value = !rehearseOpen.peek(); }}>
      <Ring value={progress(list.steps, mem.done)} />
      {!rail && <span class="t">{all ? "All set" : list.title}</span>}
      {!rail && !all && <span class="rh-count">{done}/{list.steps.length}</span>}
    </button>
  );
}

// ---- The list and the rehearsal ---------------------------------------------------------------------------------------

const boxOf = (el: Element | null | undefined): Box | null => {
  const r = el?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};

function sceneFor(row: Element | null): Scene {
  const from = boxOf(row);
  return {
    window: { w: window.innerWidth, h: window.innerHeight },
    main: boxOf(document.querySelector("#main")),
    pane: boxOf(document.querySelector('.pane[data-focus="1"]') ?? document.querySelector(".pane")),
    // The top band's Agent button (its name says whether the panel is open); the sidebar footer keeps one only in "Sidebar only".
    agentButton: boxOf(document.querySelector('[aria-label="Open agent panel"], [aria-label="Close agent panel"]')) ?? boxOf(document.querySelector('.sb-foot [aria-label="Agent"]')),
    from: from ? { x: from.x + from.w - 12, y: from.y + from.h / 2 } : { x: 24, y: window.innerHeight - 40 },
  };
}

/** Run a step for real: close the list so the real thing is what you see. */
function doStep(id: StepId): void {
  rehearseOpen.value = false;
  switch (id) {
    case "palette": requestAnimationFrame(() => { paletteOpen.value = true; }); break;
    case "split": openOnStage(() => { applyArrangement("split-even"); }); break;
    case "look": if (!quickStyleOpen.peek()) toggleQuickStyle(); break;
    case "agent": openOnStage(toggleAgentPanel); break;
    case "labs": navigate("settings/labs"); break;
  }
}

/** Where the list stands: beside the chip when there is one, else the window's bottom-left corner. */
function anchorStyle(): Record<string, string> {
  const chip = boxOf(document.querySelector("[data-rehearse-chip]"));
  if (!chip) return { left: "12px", bottom: "12px" };
  const left = Math.min(chip.x + chip.w + 8, window.innerWidth - 300);
  const bottom = Math.max(8, window.innerHeight - (chip.y + chip.h));
  return { left: `${Math.max(8, left)}px`, bottom: `${bottom}px` };
}

/** "⌘⇧L" or "Ctrl+Shift+L" as one cap per key. */
export const keycaps = (s: string): string[] => (s.includes("+") ? s.split("+") : [...s]).map((k) => k.trim()).filter(Boolean);

/** The hand and the ghosts. Decoration: the list says what it shows in words. */
function GhostLayer({ r, step }: { r: Rehearsal; step: StepId }) {
  const hand = useRef<HTMLDivElement>(null);
  const reduced = reducedMotion();
  const [phase, setPhase] = useState<"walk" | "shown" | "fade">(reduced || r.path.length < 2 ? "shown" : "walk");
  const [cycle, setCycle] = useState(0);

  useEffect(() => {
    if (reduced) return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, f: () => void) => { timers.push(setTimeout(f, ms)); };
    const loop = () => later(2600, () => { setPhase("fade"); later(450, () => setCycle((c) => c + 1)); });
    if (r.path.length < 2) { setPhase("shown"); loop(); return () => timers.forEach(clearTimeout); }
    setPhase("walk");
    const el = hand.current;
    const start = r.path[0] ?? { x: 0, y: 0 };
    const [x0, y0] = [start.x, start.y];
    const anim = springAnimator([x0, y0], SPRINGS.gentle, ([x, y]) => { if (el) el.style.transform = `translate(${x}px, ${y}px)`; }, { tolerance: [0.75, 0.75] });
    anim.jump([x0, y0]);
    let i = 1;
    const next = () => {
      const p = r.path[i++];
      if (!p) { setPhase("shown"); loop(); return; }
      anim.to([p.x, p.y], next);
    };
    later(220, next);
    return () => { anim.stop(); timers.forEach(clearTimeout); };
  }, [r, cycle, reduced]);

  const at = (phase === "walk" ? r.path[0] : r.path[r.path.length - 1]) ?? { x: 0, y: 0 };
  const keyLead = r.keys ? 0.42 : 0;
  return (
    <div class="rh-layer" data-phase={phase} data-step={step} aria-hidden="true" key={cycle}>
      {r.keys && <div class="rh-keys" style={{ left: `${(r.ghosts[0]?.box.x ?? 0) + (r.ghosts[0]?.box.w ?? 0) / 2}px`, top: `${Math.max(8, (r.ghosts[0]?.box.y ?? 0) - 52)}px` }}>
        {keycaps(r.keys).map((k, i) => <kbd key={i} style={{ "--i": `${i}` }}>{k}</kbd>)}
      </div>}
      {r.ghosts.map((g, i) => (
        <div key={i} class="rh-ghost" data-kind={g.kind} style={{ left: `${g.box.x}px`, top: `${g.box.y}px`, width: `${g.box.w}px`, height: `${g.box.h}px`, "--d": `${g.delay + keyLead}s` }}>
          {g.label && <span class="rh-ghost-label">{g.label}</span>}
          {g.kind === "switch" && <span class="rh-ghost-switch"><span /></span>}
          {g.rows ? <span class="rh-ghost-rows">{Array.from({ length: g.rows }, (_, j) => <span key={j} style={{ "--w": `${88 - j * 17}%` }} />)}</span> : null}
        </div>
      ))}
      {!reduced && r.path.length >= 2 && (
        <div ref={hand} class="rh-hand" style={{ transform: `translate(${at.x}px, ${at.y}px)` }}>
          <svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true"><path d="M2 1.5v16.2l4.3-3.9 2.9 6.6 3-1.3-2.9-6.5 5.8-.4z" /></svg>
        </div>
      )}
    </div>
  );
}

/** The list (beside the chip) with the card for the step you point at, and the rehearsal over the screen. */
export function Rehearse() {
  const on = labRehearse.value;
  const open = on && rehearseOpen.value;
  useOverlayHold("rehearse", open);
  useEffect(() => {
    if (!on) return;
    wireRehearsal();
    return () => { unwireRehearsal(); rehearseOpen.value = false; };
  }, [on]);
  if (!open) return null;
  return <RehearseList />;
}

function RehearseList() {
  const mem = rehearseMemory.value;
  const list = currentList();
  const steps = list.steps;
  const [active, setActive] = useState<StepId | null>(null);
  const [pinned, setPinned] = useState<StepId | null>(null);
  const [rehearsal, setRehearsal] = useState<{ id: StepId; r: Rehearsal } | null>(null);
  const [style, setStyle] = useState<Record<string, string>>(anchorStyle);
  const [cardTop, setCardTop] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);
  useExit(wrap);
  const rows = useRef(new Map<StepId, HTMLButtonElement>());
  const shown = active ?? pinned;

  // Start on the next step to do, so the list opens already showing one.
  useLayoutEffect(() => {
    const first = nextStep(steps, mem.done) ?? steps[0] ?? null;
    setActive(first);
    rows.current.get(first as StepId)?.focus();
  }, []);

  // Lay out the rehearsal for the step in view, again when the window changes size.
  useLayoutEffect(() => {
    if (!shown) { setRehearsal(null); return; }
    let note: string | undefined;
    const place = () => {
      const row = rows.current.get(shown) ?? null;
      const info = STEPS[shown];
      const keys = info.shortcut ? formatShortcut(info.shortcut) : undefined;
      const r = rehearsalFor(shown, sceneFor(row), keys);
      note = r.note;
      setRehearsal({ id: shown, r });
      setStyle(anchorStyle());
      if (row && wrap.current) setCardTop(Math.max(0, row.getBoundingClientRect().top - wrap.current.getBoundingClientRect().top - 6));
    };
    place();
    const sc = STEPS[shown].shortcut;
    const spoken = rehearsalWords(shown, sc ? formatShortcut(sc) : undefined);
    announce(note ? `${spoken} ${note}` : spoken, { key: "rehearse-show", coalesceMs: 400 });
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [shown]);

  // Escape closes; a press outside the list closes it too.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      rehearseOpen.value = false;
      (document.querySelector("[data-rehearse-chip]") as HTMLElement | null)?.focus();
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (t && (wrap.current?.contains(t) || t.closest?.("[data-rehearse-chip]"))) return;
      rehearseOpen.value = false;
    };
    document.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", down, true);
    return () => { document.removeEventListener("keydown", key, true); document.removeEventListener("pointerdown", down, true); };
  }, []);

  const move = (e: KeyboardEvent, id: StepId) => {
    const i = steps.indexOf(id);
    const to = e.key === "ArrowDown" ? steps[(i + 1) % steps.length] : e.key === "ArrowUp" ? steps[(i - 1 + steps.length) % steps.length] : e.key === "Home" ? steps[0] : e.key === "End" ? steps[steps.length - 1] : undefined;
    if (!to) return;
    e.preventDefault();
    rows.current.get(to)?.focus();
  };

  const doneCount = steps.filter((s) => mem.done.includes(s)).length;
  const all = doneCount === steps.length;
  const info = shown ? STEPS[shown] : null;
  const isDone = !!shown && mem.done.includes(shown);

  return (
    <Portal>
      {rehearsal && <GhostLayer key={rehearsal.id} r={rehearsal.r} step={rehearsal.id} />}
      <div ref={wrap} class="rh-wrap" style={style} onPointerLeave={() => setActive(null)}>
        <div class="rh-list" role="dialog" aria-label={list.title}>
          <div class="rh-head">
            <Ring value={progress(steps, mem.done)} size={18} />
            <span class="rh-title">{all ? "All set" : list.title}</span>
            <span class="rh-of">{doneCount} of {steps.length}</span>
          </div>
          <ul class="rh-steps">
            {steps.map((id) => {
              const done = mem.done.includes(id);
              return (
                <li key={id}>
                  <button type="button" class="rh-step" ref={(el) => { if (el) rows.current.set(id, el); else rows.current.delete(id); }}
                    aria-current={shown === id ? "step" : undefined} data-done={done ? "" : undefined}
                    aria-label={`${STEPS[id].title}${done ? ", done" : ""}`} aria-describedby={shown === id ? "rh-card-body" : undefined}
                    onPointerEnter={() => setActive(id)} onFocus={() => setActive(id)}
                    onClick={() => setPinned(id)} onKeyDown={(e) => move(e, id)}>
                    <span class="rh-check" aria-hidden="true">{done && <Icon name="check" size={10} />}</span>
                    <span class="rh-step-t">{STEPS[id].title}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div class="rh-foot">
            <button type="button" class="rh-quiet" onClick={() => { remember({ ...rehearseMemory.peek(), hidden: true }); rehearseOpen.value = false; announce(`${list.title} put away. "Getting started" in the command bar brings it back.`); }}>
              {all ? "Put it away" : "Hide this list"}
            </button>
          </div>
        </div>
        {info && (
          <div class="rh-card" style={{ marginTop: `${cardTop}px` }}>
            <div class="rh-card-t">{info.title}{info.shortcut && <kbd class="rh-kbd">{formatShortcut(info.shortcut)}</kbd>}</div>
            <p class="rh-card-b" id="rh-card-body">{isDone ? info.tip : info.body}</p>
            <div class="rh-card-foot">
              <span class="rh-seen">{rehearsal?.r.note ?? (isDone ? "Done. Showing it again." : "Showing it on your screen.")}</span>
              <button type="button" class="rh-go" onClick={() => doStep(info.id)}>{info.action}</button>
            </div>
          </div>
        )}
      </div>
    </Portal>
  );
}
