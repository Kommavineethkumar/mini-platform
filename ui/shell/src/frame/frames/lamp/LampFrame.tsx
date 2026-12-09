// Lamp, the frame of the Night pack (ui/mock/designs/night.*): a 44px rail of dim app icons, a 42px strip of quiet titles
// for the app in focus, and one line of light that glides under the current title. In a split, each pane wears a small tag
// and the same light along its top edge when it has the focus. Styles: lamp.css, all under :root[data-frame="lamp"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// selector (../model.ts); the light is ../indicator.ts and the optimistic current title ../useCurrent.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { formatShortcut, Icon, useOverlayHold } from "@mini/kit";
import { keyOf } from "../../../state/sidebarModel";
import { categoryIcon } from "../../../state/launcher";
import { focused, itemTitle, openCore } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, DragRegion, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewAction, useSplit } from "../actions";
import { InboxButton } from "../../Inbox";
import { FrameField } from "../FrameField";
import { FrameMenuButton } from "../FrameMenu";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameLists, frameUserName, rowState, viewTitle, type ChromeApp } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";

/**
 * Chromium leaves a title reached with Tab cut off by the strip's edge (WebKit scrolls it into view by itself). Keyboard focus
 * only: scrolling under a press would move the title out from under the pointer before the click lands.
 */
function showFocusedTitle(e: FocusEvent): void {
  const t = e.target as HTMLElement | null;
  if (t?.matches?.(":focus-visible")) t.closest(".lamp-tb")?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}

/** The light keeps this much room on either side of the current title when it scrolls the strip to show it (as the mock). */
const SCROLL_MARGIN = 24;

// ───────────── the rail: dim icons that wake up on hover and focus ─────────────

/**
 * The mock's rail draws every app as a 17px line glyph in the rail's ink, never a coloured picture. Mini's own apps have a
 * glyph from the kit's set; any other app gets the glyph of its category (the one the launcher shows before an icon loads), so
 * the rail stays one family of strokes whatever is installed.
 */
const RAIL_GLYPH: Record<string, string> = {
  "dev.mini.dashboard": "chart", "dev.mini.browser": "globe", "dev.mini.agent": "agent", "dev.mini.notes": "doc",
  "dev.mini.files": "folder", "dev.mini.terminal": "term", "dev.mini.editor": "code", "dev.mini.recipes": "wand",
  "dev.mini.sysmon": "cpu", "dev.mini.vault": "key", "dev.mini.builder": "puzzle", "dev.mini.teamboard": "kanban",
};
export const railGlyph = (app: ChromeApp["app"]): string => RAIL_GLYPH[app.id] ?? categoryIcon(app);

/** An app on the rail: the sidebar's app button (open, drag to a pane, context menu) drawn as a dim icon with Lamp's marks. */
function RailApp({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <span class="lamp-rw">
      <button type="button" class="frame-hit lamp-rb" aria-label={label} data-tip={label} aria-current={current ? "true" : undefined}
        data-open={open && !current ? "" : undefined} {...props}>
        <Icon name={railGlyph(app)} size={17} stroke={1.6} />
        {working ? <i class="lamp-bz" aria-hidden="true" /> : needs && <i class="lamp-at" aria-hidden="true" />}
      </button>
      <UpdateButton appId={app.id} class="lamp-upd" />
      {menu}
    </span>
  );
}

/**
 * The rail's tips, as the mock's: a label that opens to the right of the hovered (or keyboard-focused) button after a short
 * wait. The mock draws them with CSS on the button; here the app list scrolls, which would clip a tip drawn inside it, so one
 * tip is drawn for the whole rail, fixed beside the button it names (WKWebView does not show `title` tooltips either).
 */
function useRailTip() {
  const [tip, setTip] = useState<{ text: string; y: number } | null>(null);
  const on = useRef<HTMLElement | null>(null);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const show = (el: HTMLElement | null) => {
    if (el === on.current) return;
    on.current = el;
    window.clearTimeout(timer.current);
    setTip(null);
    if (!el || el.getAttribute("aria-expanded") === "true") return;
    timer.current = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      setTip({ text: el.dataset.tip ?? "", y: r.top + r.height / 2 });
    }, 400);
  };
  const target = (e: Event) => (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-tip]") ?? null;
  const handlers = {
    onPointerOver: (e: PointerEvent) => { if (e.pointerType !== "touch") show(target(e)); },
    onPointerLeave: () => show(null),
    // A press puts the tip away and keeps it away until the pointer moves to another button (as a native tooltip does).
    onPointerDown: (e: PointerEvent) => { on.current = target(e); window.clearTimeout(timer.current); setTip(null); },
    onFocusIn: (e: FocusEvent) => { const t = e.target as HTMLElement; if (t.matches(":focus-visible")) show(target(e)); },
    onFocusOut: () => show(null),
  };
  // The tip reaches over the pane beside the rail, where a native page would draw on top of it.
  useOverlayHold("lamp-rail-tip", !!tip?.text);
  const element = tip && tip.text ? <span class="lamp-tip" role="presentation" aria-hidden="true" style={{ top: `${tip.y}px` }}>{tip.text}</span> : null;
  return { handlers, element };
}

/** The rail runs up to the window's top-left, beside macOS's window buttons: its bare ground drags the window like the strip
 *  next to it (windowDrag.ts); its app buttons keep their presses. Below the apps: Library and Settings (the mock has no place
 *  for them and the default sidebar's footer is gone, so they sit with the search and the account), then search and you. */
function Rail() {
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;
  const tip = useRailTip();
  return (
    <nav class="lamp-rail" data-glass="" data-glass-id="lamp-rail" data-window-drag="" {...trafficProps()} aria-label="Apps" data-mini-region="shell.sidebar" data-mini-region-label="Apps" {...tip.handlers}>
      <div class="lamp-apps">
        {apps.map((a) => <RailApp key={a.app.id} entry={a} />)}
      </div>
      <button type="button" class="frame-hit lamp-rb lamp-lib" aria-label="Library" data-tip="Library" onClick={() => openCore("library")}>
        <Icon name="grid" size={17} stroke={1.6} />
      </button>
      <button type="button" class="frame-hit lamp-rb" aria-label="Settings" data-tip="Settings" onClick={() => openCore("settings")}>
        <Icon name="gear" size={17} stroke={1.6} />
      </button>
      <FrameMenuButton class="frame-hit lamp-rb" omit={["library", "settings"]} tip>
        <Icon name="layers" size={17} stroke={1.6} />
      </FrameMenuButton>
      <span class="lamp-mew" data-tip="Inbox">
        <InboxButton class="frame-hit lamp-rb lamp-bell" size={17} stroke={1.6} />
      </span>
      <button type="button" class="frame-hit lamp-rb lamp-pal" aria-label="Search everything" data-tip={`Search everything (${formatShortcut("Mod+K")})`} onClick={openPalette}>
        <Icon name="search" size={17} stroke={1.6} />
      </button>
      <span class="lamp-mew" data-tip={name}>
        <AccountMenuButton class="frame-hit lamp-rb lamp-me" label={`${name}. Account and organisation`}>
          <i class="lamp-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</i>
        </AccountMenuButton>
      </span>
      {tip.element}
    </nav>
  );
}

// ───────────── the strip: quiet titles, and the lamp that slides under the current one ─────────────

function Strip() {
  const f = focused.value;
  const appId = f?.appId ?? null;
  const rows = focusedRows(frameLists.value, appId);
  // The light pulses while the current app has a working island entry, whichever app that is: the mock pulses only for a
  // working Agent because the Agent is the only app there that publishes one, and in the shell any app can.
  const working = !!f && frameApps.value.some((a) => a.current && a.working);
  const { currentKey, activate } = useOptimisticCurrent(rows, appId);
  const add = useNewAction(appId);
  const split = useSplit();

  // With nothing listed, the view in focus is the one title, plain text with nothing to press, so the light still says where
  // you are.
  const lone = f && !rows.length ? viewTitle(f) || itemTitle(f).app : "";
  const box = useRef<HTMLDivElement>(null);
  const lamp = useRef<HTMLSpanElement>(null);
  useIndicator(box, lamp, '.lamp-hit[aria-current="true"] > span, .lamp-lone > span', lone ? `lone:${f?.id ?? ""}` : currentKey, { scrollMargin: SCROLL_MARGIN });

  return (
    <DragRegion label="Window" class="lamp-strip" data-glass="" data-glass-id="lamp-strip" {...trafficProps()} data-working={working ? "" : undefined}>
      <div ref={box} class="lamp-tabs" onFocusIn={showFocusedTitle}>
        <ul class="lamp-tl" aria-label={f ? `${itemTitle(f).app} titles` : "Titles"}>
          {rows.map((e) => {
            const key = keyOf(e);
            const hint = e.subtitle ? `${e.title}, ${e.subtitle}` : e.title;
            return (
              <li key={key} class="lamp-tb" data-st={rowState(e)}>
                <button type="button" class="lamp-hit" title={hint} aria-current={key === currentKey ? "true" : undefined} onClick={() => void activate(e)}>
                  <span>{e.title}</span>
                </button>
                {e.kind === "tab" && (
                  <button type="button" class="frame-hit lamp-x" aria-label={`Close ${e.title}`} title="Close tab" onClick={() => void closeEntry(e)}>
                    <Icon name="x" size={11} stroke={2} />
                  </button>
                )}
              </li>
            );
          })}
          {lone && <li class="lamp-tb"><span class="lamp-hit lamp-lone"><span>{lone}</span></span></li>}
        </ul>
        <span ref={lamp} class="lamp-light" aria-hidden="true" />
      </div>
      {add && (
        <button type="button" class="frame-hit lamp-ib lamp-plus" aria-label={add.label} title={add.label} onClick={add.press}>
          <Icon name="plus" size={17} stroke={1.6} />
        </button>
      )}
      <span class="lamp-grow window-drag-space" />
      <div class="lamp-tools">
        {split && (
          <button type="button" class="frame-hit lamp-ib" aria-label={split.label} title={split.label} aria-pressed={split.on} onClick={split.press}>
            <Icon name="split" size={17} stroke={1.6} />
          </button>
        )}
        <MoreActionsButton class="frame-hit lamp-ib">
          <Icon name="more" size={17} stroke={1.6} />
        </MoreActionsButton>
      </div>
      <WindowCaption />
    </DragRegion>
  );
}

export function LampChrome() {
  return <><Rail /><Strip /></>;
}

// ───────────── a pane: the tag in a split, and the field's underline for Browser ─────────────

export function LampPaneHead({ item, multi, onPointerDown }: PaneHeadProps) {
  const app = itemTitle(item).app;
  const title = viewTitle(item);
  return (
    <>
      {multi && (
        <div class="lamp-tag" onPointerDown={onPointerDown} title="Drag to move this view" data-mini-region="shell.pane-header" data-mini-region-label="Pane header">
          <span data-crumb="">{app}</span>
          {title && title !== app && <span>{title}</span>}
        </div>
      )}
      <FrameField item={item} class="lamp-field" variant="bare" tabChip={false} />
    </>
  );
}

export const lamp: FrameDef = { id: "lamp", Chrome: LampChrome, PaneHead: LampPaneHead, field: "pane" };
