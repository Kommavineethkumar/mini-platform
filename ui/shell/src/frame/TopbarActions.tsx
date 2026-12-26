// The fixed top-bar action strip (docs/design/app-kinds.md § 7.5, AK17): the focused app's own commands as a compact toolbar in the
// top band. Icon buttons in one tab stop (arrow keys move inside, Home and End jump), "More" for what does not fit and for
// "Customize actions…" (show, hide, reorder) and "Reset to default" (that menu: MoreActions.tsx). Not drawn while Mini is locked.
// State: state/topbarActions.ts.
//
// Copy as call (labs.copycall): while the calls are shown (⌥ held on a Mac, or the show-calls chord's toggle anywhere), the
// button the pointer or focus is on shows its `mini call` line in a chip with Copy (callView.tsx); the copy key copies the focused
// button's line and a press copies instead of running. More shows nothing.
import type { JSX } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Icon, Spinner, isApplePlatform, usePending, useTooltip } from "@mini/kit";
import type { TopbarAction } from "@mini/types/topbar";
import { lockedNow } from "../state/audience";
import { labCopyCall } from "../state/labSignals";
import { finished, hasChoices, pressTopbarAction, running, strip, topbarShortcut, wireTopbarActions } from "../state/topbarActions";
import { appById } from "../state/store";
import { CallChip, copyCallLine, isControlCopyKey, pressCopies, topbarCallLine, useCallsShown } from "./callView";
import { shortcutLabel, useMoreActions } from "./MoreActions";
import { BAND_ICON } from "./PaneCount";
import "./topbarActions.css";

export { shortcutLabel };

const MAC = isApplePlatform();

/**
 * What an action's button shows: its icon, a spinner once the press has run for a second (the kit's ladder, `usePending`), and a tick
 * for a moment after such a press ended well. All in one box, so nothing beside it moves.
 */
function ActionGlyph({ icon, busy, done }: { icon: string; busy: boolean; done: boolean }) {
  const stage = usePending(busy);
  const spin = stage === "spin" || stage === "stage", tick = done && !busy;
  return (
    <span class="tb-ag" aria-hidden="true">
      <span class="tb-ag-i" data-on={spin || tick ? "0" : "1"}><Icon name={icon} size={BAND_ICON} /></span>
      {spin && <span class="tb-ag-i came"><Spinner size={14} color="currentColor" label="" /></span>}
      {tick && <span class="tb-ag-i came ok"><Icon name="check" size={BAND_ICON} /></span>}
    </span>
  );
}

/** One button of the strip, with the kit's tooltip and its shortcut as keycaps like the band's own buttons beside it. `plain` leaves the
 *  system's title (the shortcut's call line shows under the button then). */
function ActionButton({ a, plain, describedBy, onFocus, onBlur, ...rest }: { a: TopbarAction; plain: boolean; describedBy?: string; onFocus: () => void; onBlur: () => void } & Omit<JSX.HTMLAttributes<HTMLButtonElement>, "onFocus" | "onBlur" | "action">) {
  const { anchor, tip } = useTooltip({ label: a.title, shortcut: a.shortcut, disabled: plain });
  return (
    <>
      <button type="button" class="ib tb-act" data-tbact={a.id} aria-label={a.title} aria-keyshortcuts={a.shortcut} {...anchor} {...rest}
        aria-describedby={describedBy ?? (a.shortcut ? anchor["aria-describedby"] : undefined)}
        onFocus={(e) => { anchor.onFocus(e); onFocus(); }} onBlur={() => { anchor.onBlur(); onBlur(); }} />
      {tip}
    </>
  );
}

export function TopbarActions() {
  useEffect(() => { wireTopbarActions(); }, []);
  const more = useMoreActions();
  const moreTip = useTooltip({ label: "More actions" });
  delete moreTip.anchor["aria-describedby"]; // its name already says it
  const [cur, setCur] = useState<number | "more">(0);
  const bar = useRef<HTMLDivElement>(null);
  // The pointer or focus can arrive before the user presses the show-calls shortcut.
  const trackCalls = labCopyCall.value;
  const shown = useCallsShown();
  // The control call view speaks for: the one under the pointer, else the focused one, else the last of these while the calls
  // stay shown (so the pointer can travel to the chip's Copy). "more" is a control too, and has no line.
  const [hover, setHover] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const sticky = useRef<string | null>(null);
  const moreNote = useId();

  // Shortcuts declared by the focused app work while the shell has the keyboard (keys pressed inside an app frame never reach it).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const hit = topbarShortcut(e, MAC);
      if (hit) { e.preventDefault(); void pressTopbarAction(hit.appId, hit.action); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const s = strip.value;
  if (!s || !more || lockedNow.value) return null;
  const { model, appId, appName, preview } = s;
  // "More" is there for what does not fit, or for a choice of the person's to take back. A right-click opens it at any time, and the
  // view's own menu has "Customize actions…", so a ⋯ that holds nothing else does not stand beside the app's own ⋯.
  const withMore = model.more.length > 0 || hasChoices(appId) || !model.visible.length || more.expanded;
  const buttons = model.visible.length + (withMore ? 1 : 0);
  const at = withMore && cur === "more" ? model.visible.length : Math.min(cur === "more" ? buttons - 1 : cur, buttons - 1);
  // A running action stays focusable and in the strip's one tab stop (aria-disabled, not `disabled`, which would drop focus), so
  // the press is refused here instead.
  const busy = (a: TopbarAction) => running.value.has(`${appId}/${a.id}`);
  const press = (a: TopbarAction) => { if (!preview && !busy(a)) void pressTopbarAction(appId, a); };
  // The badge counts what waits in More for the eye; its words reach assistive tech as the button's description (the name stays
  // "More actions", the same as every other More).
  const overflow = model.more.length;
  // A Builder preview is not installed, so its buttons have no call to show.
  const callOf = (a: TopbarAction | undefined): string | null => (a && !preview ? topbarCallLine(appById.value.get(appId)?.manifest, a) : null);
  const live = hover ?? focusId;
  if (!shown) sticky.current = null;
  else if (live) sticky.current = live;
  const target = shown ? model.visible.find((a) => a.id === (live ?? sticky.current)) : undefined;
  const targetLine = callOf(target);
  const chipId = `tb-call-${appId}`;
  const targetEl = target && targetLine ? [...(bar.current?.querySelectorAll<HTMLElement>("button[data-tbact]") ?? [])].find((b) => b.dataset.tbact === target.id) : null;

  const move = (to: number) => {
    const all = bar.current?.querySelectorAll<HTMLButtonElement>("button[data-tbact]");
    if (!all?.length) return;
    const i = (to + all.length) % all.length;
    setCur(withMore && i === all.length - 1 ? "more" : i);
    all[i].focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (isControlCopyKey(e)) {
      const id = (e.target as HTMLElement | null)?.closest?.("button[data-tbact]")?.getAttribute("data-tbact");
      const line = callOf(model.visible.find((a) => a.id === id));
      if (line) { e.preventDefault(); copyCallLine(line); }
      return;
    }
    if (e.key === "ArrowRight") { e.preventDefault(); move(at + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); move(at - 1); }
    else if (e.key === "Home") { e.preventDefault(); move(0); }
    else if (e.key === "End") { e.preventDefault(); move(buttons - 1); }
  };

  return (
    <div ref={bar} class="tb-acts nodrag" data-mini-region="shell.topbar-actions" data-mini-region-label={`${appName} actions`} role="toolbar" aria-label={`${appName} actions`} data-testid="topbar-actions" data-app={appId} onKeyDown={onKeyDown as never}
      onContextMenu={(e) => { e.preventDefault(); more.open(e.currentTarget as HTMLElement); }}>
      {model.visible.map((a, i) => (
        <ActionButton key={a.id} a={a} plain={shown && !!callOf(a)} {...(preview || !/^[A-Za-z0-9_.:-]{1,60}$/.test(a.id) ? {} : { "data-mini-region": `shell.topbar-action.${a.id}`, "data-mini-region-label": a.title, "data-mini-topbar-app": appId, "data-mini-topbar-action": a.id })} tabIndex={i === at ? 0 : -1}
          describedBy={target?.id === a.id && targetLine ? chipId : undefined}
          aria-disabled={busy(a) ? "true" : undefined} aria-busy={busy(a) ? "true" : undefined} onFocus={() => { setCur(i); if (trackCalls) setFocusId(a.id); }} onBlur={() => { if (focusId === a.id) setFocusId(null); }}
          onMouseEnter={() => { if (trackCalls) setHover(a.id); }} onMouseLeave={() => { if (hover === a.id) setHover(null); }}
          onClick={(e) => { const line = pressCopies(e) ? callOf(a) : null; if (line) copyCallLine(line); else press(a); }}>
          <ActionGlyph icon={a.icon} busy={busy(a)} done={finished.value === `${appId}/${a.id}`} />
        </ActionButton>
      ))}
      {withMore && <button type="button" class="ib tb-act tb-more" data-tbact="more" aria-label="More actions" {...moreTip.anchor} aria-describedby={overflow > 0 ? moreNote : undefined} aria-haspopup="menu" aria-expanded={more.expanded ? "true" : "false"}
        tabIndex={model.visible.length === at ? 0 : -1} onFocus={(e) => { moreTip.anchor.onFocus(e); setCur("more"); if (trackCalls) setFocusId("more"); }} onBlur={() => { moreTip.anchor.onBlur(); if (focusId === "more") setFocusId(null); }}
        onMouseEnter={() => { if (trackCalls) setHover("more"); }} onMouseLeave={() => { if (hover === "more") setHover(null); }}
        onClick={(e) => more.open(e.currentTarget as HTMLElement)}>
        <Icon name="more" size={BAND_ICON} />
      </button>}
      {withMore && moreTip.tip}
      {/* The tick, in words. */}
      <span class="sr-only" role="status">{model.visible.filter((a) => finished.value === `${appId}/${a.id}`).map((a) => `${a.title}: done`)}</span>
      {/* How many wait behind More actions: quiet words beside it ("2 more", as beside the widgets' own overflow), not a badge on it. Drawn for the eye only; the same news
          reaches assistive tech as the button's description. */}
      {overflow > 0 && <span class="quiet-n" aria-hidden="true">{`${overflow} more`}</span>}
      {overflow > 0 && <span id={moreNote} hidden>{`${overflow} action${overflow === 1 ? "" : "s"} in this menu`}</span>}
      {more.element}
      {target && targetLine && targetEl && <CallChip line={targetLine} anchor={targetEl.getBoundingClientRect()} id={chipId} title={target.title} />}
    </div>
  );
}

