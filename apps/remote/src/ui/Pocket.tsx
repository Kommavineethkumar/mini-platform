// Pocket Mini: one-thumb ⌘K on the phone remote (Labs: Remote's setting `labsPocket`, design hub mobile.html#pocket-mini).
// One button under the thumb opens a fan of the likeliest commands for the app Remote follows (the desktop's focused
// pane: the top view of a stack, the focused pane of a split), on an arc the thumb already sweeps. The last stop opens a
// search sheet of every command the bar offers. It mirrors for a left hand and can dock into the command bar so it
// covers nothing. Back (the browser's or the system's) closes the fan or the sheet first; there are no edge swipes.
// Every press goes through the bar's own launcher, so inputs and confirmations work exactly as on the bar.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import {
  arcPoints, arcStep, matchCommands, normalizePocketPrefs, optionsPoint, pocketCommands, pocketFan, stopHint,
  POCKET_PREFS_KEY, type PocketCommand, type PocketPrefs, type PocketStop,
} from "../pocket";
import { FeedbackIcon } from "./bits";
import type { RemoteCtl } from "./state";
import { launch } from "./TouchBar";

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

export interface PocketProps { ctl: RemoteCtl; prefs: PocketPrefs; setPrefs: (p: Partial<PocketPrefs>) => void }

export function Pocket({ ctl, prefs, setPrefs }: PocketProps) {
  const app = ctl.target.app;
  const [layer, setLayer] = useState<Layer>(null);
  const [active, setActive] = useState(0);
  const [said, setSaid] = useState("");
  const kk = useRef<HTMLButtonElement>(null);
  const arc = useRef<HTMLFieldSetElement>(null);
  const commands = useMemo(() => pocketCommands(ctl.layout), [ctl.layout]);
  const stops = useMemo(() => pocketFan(commands), [commands]);
  const points = useMemo(() => arcPoints(stops.length, prefs.hand), [stops.length, prefs.hand]);
  const opts = optionsPoint(prefs.hand);
  const name = app?.name ?? "this app";

  const close = (why?: string) => { setLayer(null); if (why) setSaid(why); };
  useBackCloses(layer !== null, () => { setLayer(null); setSaid(layer === "sheet" ? "Back closed the search." : "Back closed the fan."); kk.current?.focus(); });

  // The fan follows the pane: when Remote moves to another app, an open fan or sheet closes rather than change under the thumb.
  const appId = app?.id ?? null;
  const lastApp = useRef(appId);
  useEffect(() => {
    if (lastApp.current === appId) return;
    lastApp.current = appId;
    if (layer) close(app ? `Now on ${app.name}. The fan closed; open it again for ${app.name}'s commands.` : "The fan closed.");
  }, [appId]);

  // Opening puts the keyboard on the first stop, so arrow keys work at once.
  useLayoutEffect(() => {
    if (layer !== "fan") return;
    arc.current?.querySelector<HTMLButtonElement>(`[data-stop="${active}"]`)?.focus();
  }, [layer, active]);

  if (!app) return null;

  const openFan = () => {
    ctl.haptic();
    setActive(0);
    setLayer("fan");
    setSaid(`Commands for ${name}: ${stops.length} stops. Arrow keys move round the arc; Escape closes.`);
  };
  const toggle = () => {
    if (layer !== "fan") { openFan(); return; }
    close("Closed.");
    kk.current?.focus();
  };
  const run = (c: PocketCommand) => {
    setLayer(null);
    kk.current?.focus();
    launch(ctl, app, c.actionId, { ...(c.action ? { action: c.action } : {}), ...(c.preset ? { preset: c.preset } : {}), ...(c.confirm ? { confirm: c.confirm } : {}), title: c.title, key: c.key });
  };
  const press = (s: PocketStop) => {
    if (s.kind === "search") { ctl.haptic(); setLayer("sheet"); setSaid(""); return; }
    run(s.command);
  };
  const onArcKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close("Closed."); kk.current?.focus(); return; }
    const idx = (e.target as HTMLElement | null)?.getAttribute?.("data-stop");
    if (idx === null || idx === undefined) return;
    const next = arcStep(e.key, Number(idx), stops.length, prefs.hand);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };
  const hand = prefs.hand === "left" ? "left" : "right";
  const arcId = "pocket-arc";

  const button = (
    <button type="button" ref={kk} class={`pocket-k${layer === "fan" ? " on" : ""}`} aria-expanded={layer === "fan"} aria-controls={arcId}
      aria-label={`Commands for ${name}`} title={`Commands for ${name}`} onClick={toggle}>
      <span aria-hidden="true">⌘K</span>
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
            const title = s.kind === "search" ? `Search ${name}` : s.command.title;
            const hint = stopHint(s, name);
            return (
              <button type="button" class={`pocket-stop${s.kind === "search" ? " search" : ""}`} data-stop={i} tabIndex={i === active ? 0 : -1}
                style={{ "--dx": `${p.dx}px`, "--dy": `${p.dy}px` } as never} title={hint} aria-describedby={`pocket-d-${i}`}
                onFocus={() => setActive(i)} onClick={() => press(s)}>
                {s.kind === "search" ? <Icon name="search" size={14} /> : <FeedbackIcon state={ctl.feedback[s.command.key]} icon={s.command.icon} size={14} />}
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
      {layer === "sheet" && <PocketSheet appName={name} commands={commands} feedback={ctl.feedback} onRun={run} onClose={() => { close("Closed the search."); kk.current?.focus(); }} />}
      <p class="sr-only" aria-live="polite">{said}</p>
    </div>
  );
}

/** The last stop: every command the bar offers for this app, with a search field that has the keyboard. */
export function PocketSheet({ appName, commands, feedback, onRun, onClose }: {
  appName: string; commands: readonly PocketCommand[]; feedback: RemoteCtl["feedback"]; onRun: (c: PocketCommand) => void; onClose: () => void;
}) {
  const [q, setQ] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => { field.current?.focus(); }, []);
  const found = matchCommands(commands, q);
  return (
    <div class="modal-wrap bottom pocket-sheet-wrap">
      <div class="scrim" aria-hidden="true" onClick={onClose} />
      <div class="modal pocket-sheet" role="dialog" aria-modal="true" aria-label={`Search ${appName}`}
        onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <div class="pocket-sheet-head">
          <Icon name="search" size={14} />
          <input ref={field} class="pocket-field" type="search" value={q} aria-label={`Search ${appName}'s commands`} placeholder={`Search ${appName}`} onInput={(e) => setQ(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { e.preventDefault(); onRun(found[0]); } }} />
          <button type="button" class="tb-btn icon" aria-label="Close" onClick={onClose}><Icon name="x" size={14} /></button>
        </div>
        <div class="pocket-list">
          {found.map((c) => (
            <button type="button" class="pocket-row" title={c.description ?? c.title} onClick={() => onRun(c)}>
              <FeedbackIcon state={feedback[c.key]} icon={c.icon} size={14} />
              <span class="pocket-row-t">{c.title}{c.needsInput && <><span class="pocket-more" aria-hidden="true">…</span><span class="sr-only">, needs details</span></>}</span>
              {c.description && <span class="muted pocket-row-d">{c.description}</span>}
            </button>
          ))}
          {!found.length && <p class="muted">{commands.length ? `Nothing in ${appName}'s bar matches.` : `${appName} has no commands in the bar.`}</p>}
        </div>
      </div>
    </div>
  );
}
