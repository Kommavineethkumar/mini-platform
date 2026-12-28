// The shell at phone widths (Labs, `labs.phoneshell`; mobile.html#phone-shell, with Pocket Mini's fan brought into the
// shell): the views. `PhoneStrip` stands above the one pane on screen (Panes.tsx draws it in place of the pane switcher):
// the sidebar sheet, the previous and next pane, the room's panes by name, and Rooms (the home screen, frame/PhoneHome.tsx).
// `PaneFanMount` is the commands
// button under the thumb and the fan it opens. Both draw nothing unless `phoneMode` (store.ts) is on, which it never is
// with the lab off. The pure part is state/phoneShell.ts, the live part state/phoneShellStore.ts. Styles: phoneShell.css.
//
// The fan runs the focused pane's own commands through the palette's own path (frame/paneRun.ts): a command with a
// required field opens its form first, one that sends data out or deletes waits for a second press on its Run button,
// and the host decides every run (approval, refusal), exactly as from the palette. It adds no command of its own.
import type { ActionInfo } from "@mini/types";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, useOverlayHold, useLeaving } from "@mini/kit";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { CORE, type ViewItem } from "../state/layout";
import { layoutMode } from "../state/layoutMode";
import { runnable, usableAppActions } from "../state/teamWrites";
import { usageCounts } from "../state/rank";
import { initialValues, schemaToFields, type Field, type FormValues } from "../state/schema";
import { failToast, focusView, focused, itemTitle, paletteOpen, phoneMode, sidebarSheet, toast } from "../state/store";
import { loadUsage, usageInfo } from "../state/usage";
import { arcPoints, arcStep, awayLine, fanButtonLabel, optionsPoint, fanStops, positionLine, positionWords, stopHint, stripKey, type FanCommand, type FanStop } from "../state/phoneShell";
import { fanOpen, goPhoneHome, phoneHand, phoneHome, setPhoneHand, stepPaneTo } from "../state/phoneShellStore";
import { palettePins } from "./palette/pins";
import { isRisky } from "./palette/barRows";
import { confirmWhy, fullAction, paneActions, planRun, runAction, runsAsLine } from "./paneRun";
import { FieldInput } from "./PaneField";
import { useFanLift } from "./toastLift";
import "./phoneShell.css";

// ---------------------------------------------------------------- the strip

/**
 * Above the one pane on screen: the sidebar, the previous pane, the room's panes by name (the one on screen says where it
 * is: "Notes · 1 of 2"), the next pane, and Rooms, which goes back to the home screen. ← → on a pane's name step as the
 * arrows do (the mock's "focus the panes and use ← →"); Escape there goes back to the home screen too (the mock's "Esc goes
 * back to Rooms").
 */
export function PhoneStrip({ steps, shown, away = [] }: { steps: readonly ViewItem[]; shown: ViewItem | null; away?: readonly ViewItem[] }) {
  const at = shown ? steps.findIndex((s) => s.id === shown.id) : -1;
  const n = steps.length;
  // The strip scrolls when the names need more room than it has: the one on screen is always the one in view.
  const tabs = useRef<HTMLDivElement>(null);
  const shownId = shown?.id;
  useLayoutEffect(() => {
    const box = tabs.current, tab = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box && tab) box.scrollLeft = tab.offsetLeft - box.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
  }, [shownId, n]);
  const step = (dir: 1 | -1, refocus: boolean) => {
    // As a swipe does: the pane that comes on screen eases in from that side.
    stepPaneTo(dir === 1 ? "next" : "prev");
    if (refocus) requestAnimationFrame(() => document.querySelector<HTMLElement>('.phone-strip [role="tab"][aria-selected="true"]')?.focus());
  };
  // Panes whose app needs a computer are left out of the steps (state/phoneShellStore.ts `phonePanes`); a line under the strip
  // says which, why, and how to see them.
  const awayText = awayLine(away.map((it) => itemTitle(it).app));
  return (
    <>
    <div class="pane-switch phone-strip" role="toolbar" aria-label="Panes in this room">
      <button type="button" class="ph-btn" aria-label="Sidebar" title="Sidebar" aria-expanded={sidebarSheet.value} onClick={() => { sidebarSheet.value = !sidebarSheet.peek(); }}>
        <Icon name="sidebar" size={16} />
      </button>
      <button type="button" class="ph-btn" aria-label="Previous pane" title="Previous pane" disabled={at <= 0} onClick={() => step(-1, false)}>
        <Icon name="left" size={16} />
      </button>
      <div ref={tabs} class="ph-tabs" role="tablist" aria-label="Panes">
        {steps.map((it, i) => {
          const on = i === at;
          const name = itemTitle(it).app;
          return (
            <button key={it.id} type="button" role="tab" aria-selected={on} aria-controls={on ? `pane-${it.id}` : undefined} tabIndex={on ? 0 : -1}
              aria-label={positionWords(name, i, n)} onClick={() => focusView(it.id)}
              onKeyDown={(e) => {
                const k = (e as KeyboardEvent).key;
                if (k === "Escape") { e.preventDefault(); e.stopPropagation(); goPhoneHome(); return; }
                const d = stripKey(k);
                if (!d) return;
                e.preventDefault();
                step(d, true);
              }}>
              <span class="ps-title" dir="auto">{on ? <><span class="ph-on-name">{name}</span><span class="ph-on-at">{positionLine(name, i, n).slice(name.length)}</span></> : name}</span>
            </button>
          );
        })}
      </div>
      <button type="button" class="ph-btn" aria-label="Next pane" title="Next pane" disabled={at < 0 || at >= n - 1} onClick={() => step(1, false)}>
        <Icon name="right" size={16} />
      </button>
      <button type="button" class="ph-btn ph-rooms" aria-haspopup="dialog" aria-expanded={phoneHome.value} title="Rooms" onClick={() => { goPhoneHome(); }}>
        <Icon name="columns" size={16} /><span>Rooms</span>
      </button>
    </div>
    {awayText && <p class="ph-away" role="note" title={awayText}>{awayText}</p>}
    </>
  );
}

// ---------------------------------------------------------------- the fan

/** A fan command: the action, with what the fan says about pressing it. */
interface PaneCommand extends FanCommand { action: ActionInfo }

const needsInput = (a: ActionInfo): boolean => schemaToFields(a.input).some((f) => f.required);
const toCommand = (a: ActionInfo): PaneCommand => ({ id: a.id, title: a.title, ...(a.description ? { description: a.description } : {}), needsInput: needsInput(a), asks: isRisky(a), action: a });

/** Mounted with the other overlays (frame/FrameOverlays.tsx): only in the phone mode, in the shell's own layout, and not
 *  over the home screen (no pane is in front there). */
export function PaneFanMount() {
  if (!phoneMode.value || layoutMode.value !== "shell" || phoneHome.value) return null;
  return <PaneFan />;
}

type FanView =
  | { kind: "stops" }
  | { kind: "form"; action: ActionInfo; fields: Field[]; values: FormValues; errors: Record<string, string> }
  | { kind: "confirm"; action: ActionInfo; input: Record<string, unknown> };

function PaneFan() {
  const open = fanOpen.value;
  const hand = phoneHand.value;
  const pane = focused.value;
  const appId = pane && pane.appId !== CORE ? pane.appId : null;
  const appName = pane ? itemTitle(pane).app : null;
  const btn = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const leaving = useLeaving(box);
  const scrim = useLeaving<HTMLDivElement>();
  const [view, setView] = useState<FanView>({ kind: "stops" });
  const [at, setAt] = useState(0);
  // The host's full list (input schemas), asked for once each time the fan opens; the slim rows show until it lands.
  const [full, setFull] = useState<ActionInfo[] | null>(null);
  const fullList = useRef<Promise<ActionInfo[]> | null>(null);
  // Native pages are drawn above the shell: while the fan is open they step aside, as for the palette.
  useOverlayHold("phone-fan", open);
  useFanLift();

  useEffect(() => {
    if (!open) return;
    void loadUsage();
    const p = api.actions();
    fullList.current = p;
    p.then((list) => { if (fullList.current === p) setFull(list); }, () => { /* the slim rows stay; a press asks again */ });
    return () => { fullList.current = null; };
  }, [open]);

  const slim = usableAppActions.value, actions = useMemo(() => (full ? runnable(full) : slim), [full, slim]);
  const commands = useMemo(
    () => (appId ? paneActions(actions, appId, { usage: usageCounts(usageInfo.value), pins: palettePins.value }).map(toCommand) : []),
    [actions, appId, usageInfo.value, palettePins.value],
  );
  const stops = useMemo(() => fanStops(commands), [commands]);
  const points = useMemo(() => arcPoints(stops.length, hand), [stops.length, hand]);

  const close = (refocus = true) => {
    fanOpen.value = false;
    setView({ kind: "stops" });
    setAt(0);
    if (refocus) requestAnimationFrame(() => btn.current?.focus());
  };
  // The pane changed under the thumb (another pane stepped to, the app closed): the fan closes rather than change.
  const openedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { openedFor.current = null; return; }
    if (openedFor.current === null) { openedFor.current = pane?.id ?? ""; return; }
    if (openedFor.current !== (pane?.id ?? "")) { close(false); announce("The pane changed, so the commands closed."); }
  }, [open, pane?.id]);
  // The palette opening (the bar stop, or ⌘K) puts the fan away: the two never share the screen.
  useEffect(() => { if (open && paletteOpen.value) close(false); }, [open, paletteOpen.value]);
  // Opening moves the focus onto the first stop (only then: closed, the button never takes it from a frame).
  useLayoutEffect(() => {
    if (!open) return;
    if (view.kind === "stops") box.current?.querySelectorAll<HTMLElement>(".pf-stop")[at]?.focus();
    else if (view.kind === "confirm") box.current?.querySelector<HTMLElement>(".pf-confirm button")?.focus();
    else box.current?.querySelector<HTMLElement>(".pf-form :is(input, select, textarea)")?.focus();
  }, [open, view.kind]);

  /** Run, or show its form, or its confirm step: what `plan` says, as the palette does it. */
  const carryOut = (a: ActionInfo, fields: Field[], values: FormValues) => {
    const plan = planRun(a, fields, values, { confirmRisky: true });
    if (plan.kind === "errors") { setView({ kind: "form", action: a, fields, values, errors: plan.errors }); return; }
    if (plan.kind === "confirm") { setView({ kind: "confirm", action: a, input: plan.input }); return; }
    close();
    void runAction(a, plan.input);
  };
  const press = async (stop: FanStop<PaneCommand>) => {
    if (stop.kind === "bar") { close(false); paletteOpen.value = true; return; }
    let a: ActionInfo | null;
    try { a = await fullAction(stop.command.action, fullList.current); } catch (e) { failToast(e); return; }
    if (!fanOpen.peek()) return;
    if (!a) { toast("No app provides that action.", { icon: "warn" }); return; }
    const fields = schemaToFields(a.input);
    if (fields.some((f) => f.required)) { setView({ kind: "form", action: a, fields, values: initialValues(fields), errors: {} }); return; }
    carryOut(a, fields, initialValues(fields));
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (view.kind !== "stops") { setView({ kind: "stops" }); return; }
      close();
      return;
    }
    if (view.kind !== "stops") return;
    const to = arcStep(e.key, at, stops.length, hand);
    if (to === null) return;
    e.preventDefault();
    setAt(to);
    box.current?.querySelectorAll<HTMLElement>(".pf-stop")[to]?.focus();
  };

  const label = fanButtonLabel(appName);
  return (
    <div class="phone-fan" data-hand={hand} data-open={open ? "" : undefined}>
      {open && <div ref={scrim} class="pf-scrim" aria-hidden="true" onClick={() => close()} />}
      {open && (
        <div ref={leaving} id="phone-fan" class="pf-box">
          {view.kind === "stops" && (
            <fieldset class="pf-stops" aria-label={label} onKeyDown={onKey}>
              {stops.map((s, i) => {
                const p = points[i] ?? { dx: 0, dy: 0 };
                const name = s.kind === "bar" ? `All commands${appName && appId ? ` for ${appName}` : ""}` : s.command.title;
                const hint = stopHint(s, appName ?? "this pane");
                return (
                  <button key={s.kind === "bar" ? "bar" : s.command.id} type="button" class="pf-stop" data-kind={s.kind} tabIndex={i === at ? 0 : -1}
                    style={{ "--pf-dx": `${p.dx}px`, "--pf-dy": `${p.dy}px`, "--pf-i": i }} title={hint} aria-describedby={`pf-hint-${i}`}
                    onFocus={() => setAt(i)} onClick={() => void press(s)}>
                    <Icon name={s.kind === "bar" ? "search" : s.command.needsInput ? "edit" : s.command.asks ? "warn" : "play"} size={14} />
                    <span class="pf-name">{name}</span>
                    <span id={`pf-hint-${i}`} class="sr-only">{hint}</span>
                  </button>
                );
              })}
              <button type="button" class="pf-hand" aria-pressed={hand === "left"} style={{ "--pf-dx": `${optionsPoint(hand).dx}px`, "--pf-dy": `${optionsPoint(hand).dy}px` }} onClick={() => setPhoneHand(hand === "left" ? "right" : "left")}>
                {hand === "left" ? "Right hand" : "Left hand"}
              </button>
            </fieldset>
          )}
          {view.kind === "form" && (
            <form class="pf-panel pf-form" aria-label={`Details for ${view.action.title}`} onKeyDown={onKey} onSubmit={(e) => { e.preventDefault(); carryOut(view.action, view.fields, view.values); }}>
              <div class="pf-title">{view.action.title}</div>
              {view.fields.map((f) => (
                <FieldInput key={f.key} f={f} idPrefix="pfan_" value={view.values[f.key] ?? ""} error={view.errors[f.key]}
                  onChange={(v) => setView({ ...view, values: { ...view.values, [f.key]: v }, errors: (({ [f.key]: _x, ...r }) => r)(view.errors) })}
                  onEnter={() => carryOut(view.action, view.fields, view.values)} />
              ))}
              <div class="pf-acts">
                <Button kind="primary" size="sm" type="submit">Run {view.action.title}</Button>
                <Button size="sm" onClick={() => setView({ kind: "stops" })}>Back</Button>
              </div>
              <span class="pf-note">{runsAsLine(view.action, { confirmRisky: true })}</span>
            </form>
          )}
          {view.kind === "confirm" && (
            <fieldset class="pf-panel pf-confirm" aria-label={`Confirm ${view.action.title}`} aria-describedby="pf-confirm-why" onKeyDown={onKey}>
              <div id="pf-confirm-why" class="pf-why"><Icon name={view.action.sideEffect === "destructive" ? "danger" : "warn"} size={14} />{`${confirmWhy(view.action)} Run it?`}</div>
              <div class="pf-acts">
                <Button kind={view.action.sideEffect === "destructive" ? "danger" : "primary"} size="sm" onClick={() => { const c = view; close(); void runAction(c.action, c.input, { asked: true }); }}>Run {view.action.title}</Button>
                <Button size="sm" onClick={() => setView({ kind: "stops" })}>Back</Button>
              </div>
            </fieldset>
          )}
        </div>
      )}
      <button ref={btn} type="button" class="pf-button" aria-label={label} aria-expanded={open} aria-controls={open ? "phone-fan" : undefined} title={label}
        onClick={() => { if (fanOpen.peek()) close(); else { setView({ kind: "stops" }); setAt(0); fanOpen.value = true; } }}>
        <Icon name={open ? "x" : "zap"} size={18} />
      </button>
    </div>
  );
}
