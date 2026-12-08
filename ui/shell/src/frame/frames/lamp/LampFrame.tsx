// Lamp, the frame of the Night pack (ui/mock/designs/night.*): a 44px rail of dim app icons, a 42px strip of quiet titles
// for the app in focus, and one line of light that glides under the current title. In a split, each pane wears a small tag
// and the same light along its top edge when it has the focus. Styles: lamp.css, all under :root[data-frame="lamp"].
//
// Everything it presses is an action the default chrome already offers (../actions.tsx), and everything it reads is a shared
// selector (../model.ts); the light is ../indicator.ts and the optimistic current title ../useCurrent.ts.
import { useRef } from "preact/hooks";
import { AppIcon, Icon } from "@mini/kit";
import { api } from "../../../api/client";
import { keyOf } from "../../../state/sidebarModel";
import { categoryIcon } from "../../../state/launcher";
import { focused, itemTitle } from "../../../state/store";
import { UpdateButton } from "../../UpdateButton";
import { WindowCaption } from "../../WindowCaption";
import { AccountMenuButton, attention, closeEntry, DragRegion, MoreActionsButton, openPalette, trafficProps, useAppButton, useNewAction, useSplit } from "../actions";
import { FrameField } from "../FrameField";
import { useIndicator } from "../indicator";
import { focusedRows, frameApps, frameLists, frameUserName, rowState, viewTitle, type ChromeApp } from "../model";
import type { FrameDef, PaneHeadProps } from "../registry";
import { useOptimisticCurrent } from "../useCurrent";

/** The light keeps this much room on either side of the current title when it scrolls the strip to show it (as the mock). */
const SCROLL_MARGIN = 24;

// ───────────── the rail: dim icons that wake up on hover and focus ─────────────

/** An app on the rail: the sidebar's app button (open, drag to a pane, context menu) drawn as a dim icon with Lamp's marks. */
function RailApp({ entry }: { entry: ChromeApp }) {
  const { app, open, current, working } = entry;
  const { props, menu } = useAppButton(app);
  const needs = attention(app.id);
  const label = `${app.manifest.name}${working ? ", working" : needs ? ", needs attention" : ""}`;
  return (
    <span class="lamp-rw">
      <button type="button" class="frame-hit lamp-rb" aria-label={label} title={label} aria-current={current ? "true" : undefined}
        data-open={open && !current ? "" : undefined} {...props}>
        <AppIcon src={api.iconUrl(app.id)} size={17} fallback={categoryIcon(app)} />
        {working ? <i class="lamp-bz" aria-hidden="true" /> : needs && <i class="lamp-at" aria-hidden="true" />}
      </button>
      <UpdateButton appId={app.id} class="lamp-upd" />
      {menu}
    </span>
  );
}

/** The rail runs up to the window's top-left, beside macOS's window buttons: its bare ground drags the window like the strip
 *  next to it (windowDrag.ts); its app buttons keep their presses. */
function Rail() {
  const apps = frameApps.value.filter((a) => a.app.enabled);
  const name = frameUserName.value;
  return (
    <nav class="lamp-rail" data-window-drag="" {...trafficProps()} aria-label="Apps" data-mini-region="shell.sidebar" data-mini-region-label="Apps">
      <div class="lamp-apps">
        {apps.map((a) => <RailApp key={a.app.id} entry={a} />)}
      </div>
      <button type="button" class="frame-hit lamp-rb lamp-pal" aria-label="Search everything" title="Search everything" onClick={openPalette}>
        <Icon name="search" size={17} stroke={1.6} />
      </button>
      <AccountMenuButton class="frame-hit lamp-rb lamp-me" label={`${name}. Account and organisation`} title={name}>
        <i class="lamp-av" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</i>
      </AccountMenuButton>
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
    <DragRegion label="Window" class="lamp-strip" {...trafficProps()} data-working={working ? "" : undefined}>
      <div ref={box} class="lamp-tabs">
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
      <FrameField item={item} class="lamp-field" variant="bare" />
    </>
  );
}

export const lamp: FrameDef = { id: "lamp", Chrome: LampChrome, PaneHead: LampPaneHead, field: "pane" };
