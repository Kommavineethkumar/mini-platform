// Pocket Mini: one-thumb ⌘K on the phone remote (Labs: Remote's setting `labsPocket`, design hub mobile.html#pocket-mini).
// One button under the thumb opens a fan of the likeliest commands for the app Remote follows (the desktop's focused
// pane: the top view of a stack, the focused pane of a split), on an arc the thumb already sweeps. The last stop opens a
// search sheet of every command the bar offers. It mirrors for a left hand and can dock into the command bar so it
// covers nothing. Back (the browser's or the system's) closes the fan or the sheet first; there are no edge swipes.
// Every press goes through the bar's own launcher, so inputs and confirmations work exactly as on the bar. After the pins,
// the fan's stops go by what this person pressed most for that app on this device (src/ui/pocketUse.ts), and while a run
// is live for the followed app its Pause and Stop lead the fan, as the strip's own controls.
import type { RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, useFocusScope } from "@mini/kit";
import { liveStatus } from "../model";
import {
  arcPoints, arcRadius, arcStep, matchCommands, normalizePocketPrefs, optionsPoint, pocketCommands, pocketFan, rankCommands,
  runStopKey, runStops, stopHint, POCKET_PREFS_KEY, POCKET_STOPS, type PocketCommand, type PocketPrefs, type PocketStop, type PocketUse,
} from "../pocket";
import { FeedbackIcon } from "./bits";
import { forgetPocketUse, notePocketUse, readPocketUse } from "./pocketUse";
import type { RemoteCtl } from "./state";
import { launch, pauseRun, stopRun } from "./TouchBar";

function readPrefs(): PocketPrefs {
  try { const v = globalThis.localStorage?.getItem(POCKET_PREFS_KEY); return normalizePocketPrefs(v ? JSON.parse(v) : undefined); } catch { return normalizePocketPrefs(undefined); }
}
function writePrefs(p: PocketPrefs) {
  try { globalThis.localStorage?.setItem(POCKET_PREFS_KEY, JSON.stringify(p)); } catch { /* blocked: kept for this visit */ }
}

/** The person's hand and dock choice on this device, shared by the strip (which docks the button) and the fan. */
export function usePocketPrefs(): [PocketPrefs, (p: Partial<PocketPrefs>) => void] {
  const [prefs, setPrefs] = useState<PocketPrefs>(readPrefs);
  const update = (p: Partial<PocketPrefs>) => setPrefs((cur) => { const next = { ...cur, ...p }; writePrefs(next); return next; });
  return [prefs, update];
}

/**
 * While `open`, one history entry stands for the open layer, so the browser's or the system's back closes it before it
 * goes anywhere else. Closing it another way takes that entry off again.
 */
export function useBackCloses(open: boolean, onBack: () => void) {
  const cb = useRef(onBack);
  cb.current = onBack;
  useEffect(() => {
    if (!open) return;
    const h = globalThis.history;
    let pushed = false;
    let popped = false;
    try { h.pushState({ ...(h.state && typeof h.state === "object" ? h.state : {}), miniPocket: true }, ""); pushed = true; } catch { /* no history here */ }
    const onPop = () => { popped = true; cb.current(); };
    globalThis.addEventListener?.("popstate", onPop);
    return () => {
      globalThis.removeEventListener?.("popstate", onPop);
      if (pushed && !popped) { try { if ((h.state as { miniPocket?: boolean } | null)?.miniPocket) h.back(); } catch { /* ignore */ } }
    };
  }, [open]);
}

type Layer = null | "fan" | "sheet";
const commandIdentity = (c: PocketCommand) => JSON.stringify([c.key, c.actionId, c.preset]);
const stopIdentity = (stop: PocketStop) => stop.kind === "command" ? commandIdentity(stop.command) : stop.kind === "run" ? runStopKey(stop) : "search";

export interface PocketProps { ctl: RemoteCtl; prefs: PocketPrefs; setPrefs: (p: Partial<PocketPrefs>) => void }

export function Pocket({ ctl, prefs, setPrefs }: PocketProps) {
  const app = ctl.target.app;
  const [layer, setLayer] = useState<Layer>(null);
  const [active, setActive] = useState<{ index: number; id: string } | null>(null);
  const [said, setSaid] = useState("");
  const kk = useRef<HTMLButtonElement>(null);
  const arc = useRef<HTMLFieldSetElement>(null);
  const fanWasOpen = useRef(false);
  const sheet = useRef<HTMLDivElement>(null);
  // What this person pressed, on this device. Read again each time the fan or the sheet opens, so presses on the bar count.
  const [use, setUse] = useState<PocketUse>(readPocketUse);
  const counts = app ? use[app.id] : undefined;
  const commands = useMemo(() => rankCommands(pocketCommands(ctl.layout), counts), [ctl.layout, counts]);
  // The live run of the followed app, as the strip finds it: its Pause and Stop lead the fan.
  const run = liveStatus(ctl.snapshot, app, ctl.target.source)?.run ?? null;
  const runKey = run ? `${run.id}|${run.paused || run.status === "paused" ? "p" : "r"}` : "";
  // Keyed on the run's id and paused state, not on each snapshot's new object.
  const live = useMemo(() => runStops(run), [runKey]);
  const stops = useMemo(() => pocketFan(commands, POCKET_STOPS, live), [commands, live]);
  const radius = arcRadius(stops.length);
  const points = useMemo(() => arcPoints(stops.length, prefs.hand, radius), [stops.length, prefs.hand, radius]);
  const opts = optionsPoint(prefs.hand, radius);
  const name = app?.name ?? "this app";
  const stopIds = stops.map(stopIdentity);
  // Keep the same command if its position changes. If it went away, use its old position, clamped to the last stop.
  const kept = active ? stopIds.indexOf(active.id) : -1;
  const cur = kept >= 0 ? kept : Math.min(active?.index ?? 0, Math.max(0, stops.length - 1));
  const pickStop = (index: number) => {
    const id = stopIds[index];
    if (id) setActive((previous) => previous?.index === index && previous.id === id ? previous : { index, id });
  };

  const close = (why?: string) => { setLayer(null); if (why) setSaid(why); };
  useBackCloses(layer !== null, () => { setLayer(null); setSaid(layer === "sheet" ? "Back closed the search." : "Back closed the fan."); kk.current?.focus(); });

  // The fan follows the pane: when Remote moves to another app, an open fan or sheet closes rather than change under the thumb.
  const appId = app?.id ?? null;
  const lastApp = useRef(appId);
  const appChanged = lastApp.current !== appId;
  const closingPanel = appChanged ? (layer === "sheet" ? sheet.current : layer === "fan" ? arc.current : null) : null;
  const focusedBefore = closingPanel?.ownerDocument.activeElement;
  // The new app may have fewer stops, removing the focused button during this commit.
  const returnFocus = !!focusedBefore && !!closingPanel?.contains(focusedBefore);
  useLayoutEffect(() => {
    if (lastApp.current === appId) return;
    lastApp.current = appId;
    if (!layer) return;
    const opener = kk.current;
    const doc = opener?.ownerDocument;
    const focusedNow = doc?.activeElement;
    if (returnFocus && opener?.isConnected && (!focusedNow || focusedNow === doc?.body || focusedNow === focusedBefore)) opener.focus();
    close(app ? `Now on ${app.name}. The fan closed; open it again for ${app.name}'s commands.` : "The fan closed.");
  }, [appId]);

  // Opening puts the keyboard on the first stop. A refresh only moves focus that was already on a stop.
  const priorStop = arc.current?.ownerDocument.activeElement;
  const ownedStopFocus = !!priorStop?.hasAttribute("data-stop") && !!arc.current?.contains(priorStop);
  useLayoutEffect(() => {
    const opening = !fanWasOpen.current && layer === "fan";
    fanWasOpen.current = layer === "fan";
    if (layer !== "fan" || appChanged || (!opening && !ownedStopFocus)) return;
    const nextStop = arc.current?.querySelector<HTMLButtonElement>(`[data-stop="${cur}"]`);
    const owner = nextStop?.ownerDocument;
    const now = owner?.activeElement;
    if (!opening && now && now !== owner?.body && now !== priorStop) return;
    if (now !== nextStop) nextStop?.focus();
  });

  if (!app) return null;

  const openFan = () => {
    ctl.haptic();
    setUse(readPocketUse());
    setActive(null);
    setLayer("fan");
    setSaid(`Commands for ${name}: ${stops.length} stops. Arrow keys move round the arc; Escape closes.`);
  };
  const toggle = () => {
    if (layer !== "fan") { openFan(); return; }
    close("Closed.");
    kk.current?.focus();
  };
  const runCommand = (c: PocketCommand) => {
    setLayer(null);
    kk.current?.focus();
    notePocketUse(app.id, c.key);
    launch(ctl, app, c.actionId, { ...(c.action ? { action: c.action } : {}), ...(c.preset ? { preset: c.preset } : {}), ...(c.confirm ? { confirm: c.confirm } : {}), title: c.title, key: c.key });
  };
  const press = (s: PocketStop) => {
    if (s.kind === "search") { ctl.haptic(); setUse(readPocketUse()); setLayer("sheet"); setSaid(""); return; }
    if (s.kind === "run") {
      // Exactly the strip's control: the same call and feedback key. Pause is only offered while the run is going, so this
      // never resumes it.
      setLayer(null);
      kk.current?.focus();
      void (s.op === "pause" ? pauseRun(ctl, s.run) : stopRun(ctl, s.run));
      return;
    }
    runCommand(s.command);
  };
  const forget = () => {
    forgetPocketUse();
    setUse({});
    setSaid(`Forgot what you use on this device. ${name}'s fan is back in its usual order.`);
  };
  const onArcKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close("Closed."); kk.current?.focus(); return; }
    const idx = (e.target as HTMLElement | null)?.getAttribute?.("data-stop");
    if (idx === null || idx === undefined) return;
    const next = arcStep(e.key, Number(idx), stops.length, prefs.hand);
    if (next === null) return;
    e.preventDefault();
    pickStop(next);
  };
  const hand = prefs.hand === "left" ? "left" : "right";
  const arcId = "pocket-arc";

  const button = (
    <button type="button" ref={kk} class={`pocket-k${layer === "fan" ? " on" : ""}`} aria-expanded={layer === "fan"} aria-controls={arcId}
      aria-label={`Commands for ${name}`} title={`Commands for ${name}`} onClick={toggle}>
      <Icon name="zap" size={20} />
    </button>
  );

  return (
    <div class={`pocket hand-${hand}${prefs.docked ? " docked" : " floating"}${layer === "fan" ? " open" : ""}`}>
      {layer === "fan" && <div class="pocket-scrim" aria-hidden="true" onClick={() => close("Closed.")} />}
      {button}
      {layer === "fan" && (
        <fieldset class="pocket-arc" id={arcId} ref={arc} aria-label={`Commands for ${name}`} onKeyDown={onArcKey}>
          {stops.map((s, i) => {
            const p = points[i] ?? { dx: 0, dy: 0 };
            const title = s.kind === "search" ? `Search ${name}` : s.kind === "run" ? (s.op === "pause" ? "Pause run" : "Stop run") : s.command.title;
            const hint = stopHint(s, name);
            const cls = s.kind === "search" ? " search" : s.kind === "run" ? ` run${s.op === "stop" ? " danger" : ""}` : "";
            return (
              <button key={stopIds[i]} type="button" class={`pocket-stop${cls}`} data-stop={i} tabIndex={i === cur ? 0 : -1}
                style={{ "--dx": `${p.dx}px`, "--dy": `${p.dy}px` } as never} title={hint} aria-describedby={`pocket-d-${i}`}
                onFocus={() => pickStop(i)} onClick={() => press(s)}>
                {s.kind === "search" ? <Icon name="search" size={14} />
                  : s.kind === "run" ? <FeedbackIcon state={ctl.feedback[runStopKey(s)]} icon={s.op} size={14} />
                  : <FeedbackIcon state={ctl.feedback[s.command.key]} icon={s.command.icon} size={14} />}
                <span class="pocket-label">{title}</span>
                {s.kind === "command" && s.command.needsInput && <span class="pocket-more" aria-hidden="true">…</span>}
              </button>
            );
          })}
          {stops.map((s, i) => <span class="sr-only" id={`pocket-d-${i}`}>{stopHint(s, name)}</span>)}
          <div class="pocket-opts" style={{ "--dx": `${opts.dx}px`, "--dy": `${opts.dy}px` } as never}>
            <button type="button" class="pocket-opt" aria-pressed={prefs.hand === "left"} onClick={() => { setPrefs({ hand: prefs.hand === "left" ? "right" : "left" }); setSaid(prefs.hand === "left" ? "Right thumb: the arc bends up and to the left." : "Left thumb: the arc mirrors."); }}>
              <Icon name="hand" size={12} />Left hand
            </button>
            <button type="button" class="pocket-opt" aria-pressed={prefs.docked} onClick={() => { setPrefs({ docked: !prefs.docked }); setSaid(prefs.docked ? "The button floats over the page again." : "The button sits in the command bar now, so it covers nothing."); }}>
              <Icon name="dock" size={12} />Dock to bar
            </button>
          </div>
        </fieldset>
      )}
      {layer === "sheet" && !appChanged && (
        <PocketSheet dialogRef={sheet} appName={name} commands={commands} feedback={ctl.feedback} onRun={runCommand} ranked={!!counts && Object.keys(counts).length > 0} onForget={forget}
          onClose={() => { close("Closed the search."); kk.current?.focus(); }} />
      )}
      <p class="sr-only" aria-live="polite">{said}</p>
    </div>
  );
}

/** The last stop: every command the bar offers for this app, with a search field that has the keyboard. */
export function PocketSheet({ dialogRef, appName, commands, feedback, onRun, onClose, ranked = false, onForget }: {
  dialogRef?: RefObject<HTMLDivElement>;
  appName: string; commands: readonly PocketCommand[]; feedback: RemoteCtl["feedback"]; onRun: (c: PocketCommand) => void; onClose: () => void;
  /** Some presses are counted on this device, so the order follows them. */
  ranked?: boolean;
  /** "Forget what I use": clear every count on this device. */
  onForget?: () => void;
}) {
  const [q, setQ] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const ownDialog = useRef<HTMLDivElement>(null);
  const dialog = dialogRef ?? ownDialog;
  useLayoutEffect(() => { field.current?.focus(); }, []);
  // The sheet owns Tab while open; the existing close paths still decide where focus returns.
  useFocusScope(dialog, { trap: true, autofocus: false, restore: false });
  const found = matchCommands(commands, q);
  const owner = list.current?.ownerDocument;
  const before = owner?.activeElement;
  // A refreshed bar can move or remove the keyboard's result. Keep that command, not its old row position.
  const focusedResult = before instanceof HTMLButtonElement && list.current?.contains(before) ? before : null;
  useLayoutEffect(() => {
    if (!owner || !focusedResult || !field.current?.isConnected) return;
    const now = owner.activeElement;
    if (now && now !== owner.body) return; // Never override focus the browser or person already kept or moved.
    (focusedResult.isConnected ? focusedResult : field.current).focus();
  });
  // Enter commits a candidate and Escape cancels one. Some keyboards only report the legacy IME code.
  const composing = (e: KeyboardEvent) => e.isComposing || e.keyCode === 229;
  return (
    <div class="modal-wrap bottom pocket-sheet-wrap">
      <div class="scrim" aria-hidden="true" onClick={onClose} />
      <div ref={dialog} class="modal pocket-sheet" role="dialog" aria-modal="true" aria-label={`Search ${appName}`}
        onKeyDown={(e) => { if (e.key === "Escape" && !composing(e)) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <div class="pocket-sheet-head">
          <Icon name="search" size={14} />
          <input ref={field} class="pocket-field" type="search" value={q} aria-label={`Search ${appName}'s commands`} placeholder={`Search ${appName}`} onInput={(e) => setQ(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !composing(e) && found[0]) { e.preventDefault(); onRun(found[0]); } }} />
          <button type="button" class="tb-btn icon" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button>
        </div>
        <div ref={list} class="pocket-list">
          {found.map((c) => (
            <button key={commandIdentity(c)} type="button" class="pocket-row" title={c.description ?? c.title} onClick={() => onRun(c)}>
              <FeedbackIcon state={feedback[c.key]} icon={c.icon} size={14} />
              <span class="pocket-row-t">{c.title}{c.needsInput && <><span class="pocket-more" aria-hidden="true">…</span><span class="sr-only">, needs details</span></>}</span>
              {c.description && <span class="muted pocket-row-d">{c.description}</span>}
            </button>
          ))}
          {!found.length && <p class="muted">{commands.length ? `Nothing in ${appName}'s bar matches.` : `${appName} has no commands in the bar.`}</p>}
        </div>
        {onForget && (
          <div class="pocket-use">
            <span class="muted" id="pocket-use-line">{ranked ? "After your pins, what you use most on this device comes first. Only counts are kept, here." : "Nothing kept: the usual order."}</span>
            <button type="button" class="tb-btn sm" aria-describedby="pocket-use-line" onClick={onForget}><Icon name="trash" size={12} />Forget what I use</button>
          </div>
        )}
      </div>
    </div>
  );
}
