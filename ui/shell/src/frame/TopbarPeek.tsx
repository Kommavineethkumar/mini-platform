// The card a top-bar chip opens: the widget with its rows, buttons and box, so the person reads it and acts without leaving what they
// are doing, and "Open <app>" for the rest. The kit's Popover holds it (Escape, a press outside, focus back to the chip, native pages
// stepping aside). What it draws has been through the shared redaction function at the person's own level, as on the sidebar: while
// Presenting it shows what the sidebar would, with nothing to press, and while Mini is locked there is no chip and so no card.
import { useEffect } from "preact/hooks";
import { Icon, IconButton, Popover, useCountdown, WidgetStateLine } from "@mini/kit";
import type { WidgetData, WidgetOpen } from "@mini/types";
import { WidgetIcon } from "./widgetIcon";
import { appById } from "../state/store";
import { recordWidgetUse } from "../state/usage";
import { audienceFilter } from "../state/widgetAudience";
import { isCovered } from "../state/widgetsCovered";
import { runWidgetButton, runWidgetMany } from "../state/widgetButton";
import { isKept, keepOffered, keepToggle } from "../state/keptWidgets";
import { fixWidget, widgetLine } from "../state/widgetLine";
import { placeOf, titleWithChoice } from "../state/widgetOptions";
import { openWidgetTarget, readWidget, widgetStates } from "../state/widgets";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";
import { ChoiceName } from "./ChoiceName";
import { useSaid } from "./useSaid";
import "./topbarActions.css";
import { WidgetCovered } from "./WidgetCovered";
import { RedactedView, WidgetView } from "./WidgetView";

export const PEEK_WIDTH = 320;
const PEEK_ROWS = 6;

/**
 * The widget's footer in the card. One that opens the place the card's own button opens is not offered twice: its words ("4 more") go
 * beside that button, unless they say no more than the button does. Any other footer stays in the widget.
 */
export function peekFooter(footer: WidgetData["footer"], here: { app: string; name: string; view?: string }): { footer?: WidgetData["footer"]; beside?: string } {
  const to = footer?.open;
  if (!footer || (to && (to.app !== here.app || to.params !== undefined || (to.view ?? "main") !== (here.view ?? "main")))) return { footer };
  return footer.text.trim().toLowerCase().replace(/^open the /, "open ") === `open ${here.name}`.toLowerCase() ? {} : { beside: footer.text };
}

/** The words beside the title. A list's are the end of its figure ("open, 2 overdue"), as in the pane of a card: with it, they say something. */
export function peekWords(d: WidgetData | undefined): string {
  if (!d) return "";
  const words = d.subtitle || (d.value === undefined ? "" : d.unit) || "";
  const figure = d.value ?? d.items?.length;
  return (d.kind === "list" || d.kind === "timeline") && words && figure !== undefined && !/^\d/.test(words) ? `${figure} ${words}` : d.subtitle ?? "";
}

/** The card's inside, wherever one widget is shown by itself: under its chip, and beside the command bar's list (`beside`: its name is there already, and passing it by is no use of it). */
export function PeekBody({ w, onClose, beside }: { w: SidebarWidget; onClose: () => void; beside?: boolean }) {
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const key = instanceKey(w.app, w.widget, w.input), covered = isCovered(key), st = widgetStates.value[key];
  const live = useCountdown(st?.data);
  const { said: told, say, clear } = useSaid();
  const said = covered ? null : told;
  useEffect(() => {
    if (beside) return;
    recordWidgetUse(w.app);
    // The host's last answer can be minutes old. A paused or failing widget keeps its line, with its own button.
    if (st?.status === "ok" || st?.status === "stale") void readWidget(w, true);
  }, []);
  if (!app || !def) return null;

  const name = app.manifest.name;
  const f = live ? audienceFilter(live, def.privacy, "sidebar", key) : null;
  const full = f?.level === "full" ? f.data as unknown as WidgetData | undefined : undefined;
  const drawn = f?.level === "glance" ? f.glance : undefined;
  const state = widgetLine(w, st);
  const { taken } = state, line = covered ? null : state.line;
  const foot = peekFooter(full?.footer, { app: w.app, name, view: def.detail?.view });
  const words = peekWords(full);
  const go = (to: WidgetOpen) => { onClose(); openWidgetTarget(to); };
  return (
    <div class="tb-peek" data-testid="topbar-peek" data-widget={`${w.app}/${w.widget}`}>
      {(!beside || words) && <div class="tb-peek-h">
        {!beside && <WidgetIcon app={w.app} widget={w.widget} size={16} />}
        {!beside && <h2 class="tb-peek-t"><ChoiceName w={w} title={def.title} place={placeOf(w)} onOpen={onClose} /></h2>}
        {words && <span class="tb-peek-s">{words}</span>}
        {!beside && keepOffered.value && <span class="tb-peek-k"><IconButton icon="pin" size={14} label="Keep on screen" pressed={isKept(w)} onClick={() => { onClose(); keepToggle(w); }} /></span>}
      </div>}
      {covered ? <WidgetCovered k={key} title={def.title} />
        : full ? <WidgetView data={{ ...full, footer: foot.footer }} rows={PEEK_ROWS} interactive={f?.interactive} app={w.app} onOpen={go}
            onAction={(a) => { clear(); return runWidgetButton(w.app, a, () => void readWidget(w, true), say); }}
              onMany={(list) => { clear(); return runWidgetMany(w.app, list, () => void readWidget(w, true), say); }} />
        : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={PEEK_ROWS} />
        : drawn?.text ? <div class="wv wv-empty">{drawn.icon && <Icon name={drawn.icon} size={13} />} {drawn.text}</div>
        : <div class="wv wv-empty">Nothing to show right now.</div>}
      {line && <WidgetStateLine tone={line.tone === "info" ? "muted" : line.tone} text={line.said ? "" : line.text} action={line.action && line.actionLabel ? { label: line.actionLabel, onClick: () => { if (taken || line.action === "choose" || line.action === "signin") onClose(); fixWidget(w, state); } } : undefined} />}
      <div class="tb-peek-f">
        {!said && foot.beside && <span class="tb-peek-said"><span class="t">{foot.beside}</span></span>}
        <span class="tb-peek-said" role="status">{said && <><Icon name="check" size={13} /><span class="t">{said.text}</span></>}</span>
        {said?.undo && <button type="button" class="btn ghost sm" onClick={() => { const undo = said.undo; clear(); undo?.(); }}>Undo</button>}
        <button type="button" class="btn sm" onClick={() => go({ app: w.app, view: def.detail?.view, params: def.detail?.params })}>Open {name}</button>
      </div>
    </div>
  );
}

export function TopbarPeek({ w, at, onClose }: { w: SidebarWidget; at: { x: number; y: number }; onClose: () => void }) {
  const def = appById.value.get(w.app)?.manifest.widgets?.find((x) => x.id === w.widget);
  if (!def) return null;
  return (
    <Popover x={at.x} y={at.y} width={PEEK_WIDTH} role="dialog" modal label={titleWithChoice(w, def.title)} onClose={onClose}>
      <PeekBody w={w} onClose={onClose} />
    </Popover>
  );
}
