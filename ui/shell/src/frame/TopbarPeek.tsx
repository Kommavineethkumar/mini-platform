// The card a top-bar chip opens: the widget with its rows, buttons and box, so the person reads it and acts without leaving what they
// are doing, and "Open <app>" for the rest. The kit's Popover holds it (Escape, a press outside, focus back to the chip, native pages
// stepping aside). What it draws has been through the shared redaction function at the person's own level, as on the sidebar: while
// Presenting it shows what the sidebar would, with nothing to press, and while Mini is locked there is no chip and so no card.
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, Popover, WidgetStateLine } from "@mini/kit";
import type { WidgetData, WidgetOpen } from "@mini/types";
import { api } from "../api/client";
import { appById } from "../state/store";
import { recordWidgetUse } from "../state/usage";
import { audienceFilter } from "../state/widgetAudience";
import { runWidgetButton, sayInNotice, type SayDone } from "../state/widgetButton";
import { fixWidget, widgetLine } from "../state/widgetLine";
import { openWidgetTarget, readWidget, widgetStates } from "../state/widgets";
import { instanceKey, type SidebarWidget } from "../state/widgetsModel";
import { RedactedView, WidgetView } from "./WidgetView";

export const PEEK_WIDTH = 320;
const PEEK_ROWS = 6;
/** Closing the card this soon after a button that can be taken back leaves its Undo in a notice. */
const UNDO_MS = 7000;

/**
 * The widget's footer in the card. One that opens the place the card's own button opens is not offered twice: its words ("4 more") go
 * beside that button, unless they say no more than the button does. Any other footer stays in the widget.
 */
export function peekFooter(footer: WidgetData["footer"], here: { app: string; name: string; view?: string }): { footer?: WidgetData["footer"]; beside?: string } {
  const to = footer?.open;
  if (!footer || (to && (to.app !== here.app || to.params !== undefined || (to.view ?? "main") !== (here.view ?? "main")))) return { footer };
  return footer.text.trim().toLowerCase() === `open ${here.name}`.toLowerCase() ? {} : { beside: footer.text };
}

export function TopbarPeek({ w, at, onClose }: { w: SidebarWidget; at: { x: number; y: number }; onClose: () => void }) {
  const app = appById.value.get(w.app);
  const def = app?.manifest.widgets?.find((x) => x.id === w.widget);
  const st = widgetStates.value[instanceKey(w.app, w.widget, w.input)];
  const [said, setSaid] = useState<{ text: string; undo?: () => void; at: number } | null>(null);
  const last = useRef(said);
  last.current = said;
  const shut = useRef(false);
  useEffect(() => {
    recordWidgetUse(w.app);
    // The host's last answer can be minutes old. A paused or failing widget keeps its line, with its own button.
    if (st?.status === "ok" || st?.status === "stale") void readWidget(w, true);
    return () => {
      shut.current = true;
      const s = last.current;
      if (s?.undo && Date.now() - s.at < UNDO_MS) sayInNotice(s.text, s.undo);
    };
  }, []);
  if (!app || !def) return null;

  const title = def.title;
  const name = app.manifest.name;
  const f = st?.data ? audienceFilter(st.data, def.privacy, "sidebar") : null;
  const full = f?.level === "full" ? f.data as unknown as WidgetData | undefined : undefined;
  const drawn = f?.level === "glance" ? f.glance : undefined;
  const state = widgetLine(w, st);
  const { line, taken } = state;
  const foot = peekFooter(full?.footer, { app: w.app, name, view: def.detail?.view });
  const say: SayDone = (text, undo) => { if (shut.current) sayInNotice(text, undo); else setSaid({ text, undo, at: Date.now() }); };
  const go = (to: WidgetOpen) => { onClose(); openWidgetTarget(to); };
  return (
    <Popover x={at.x} y={at.y} width={PEEK_WIDTH} role="dialog" modal label={title} onClose={onClose}>
      <div class="tb-peek" data-testid="topbar-peek" data-widget={`${w.app}/${w.widget}`}>
        <div class="tb-peek-h">
          <AppIcon src={api.iconUrl(w.app)} size={16} fallback="box" />
          <h2 class="tb-peek-t">{title}</h2>
          {full?.subtitle && <span class="tb-peek-s">{full.subtitle}</span>}
        </div>
        {full
          ? <WidgetView data={{ ...full, footer: foot.footer }} rows={PEEK_ROWS} interactive={f?.interactive} app={w.app} onOpen={go}
              onAction={(a) => { setSaid(null); return runWidgetButton(w.app, a, () => void readWidget(w, true), say); }} />
          : f?.level === "redacted" && f.data ? <RedactedView data={f.data} limitedBy={f.limitedBy} rows={PEEK_ROWS} />
          : drawn?.text ? <div class="wv wv-empty">{drawn.icon && <Icon name={drawn.icon} size={13} />} {drawn.text}</div>
          : <div class="wv wv-empty">Nothing to show right now.</div>}
        {line && <WidgetStateLine tone={line.tone === "info" ? "muted" : line.tone} text={line.text} action={line.action && line.actionLabel ? { label: line.actionLabel, onClick: () => { if (taken) onClose(); fixWidget(w, state); } } : undefined} />}
        <div class="tb-peek-f">
          {!said && foot.beside && <span class="tb-peek-said"><span class="t">{foot.beside}</span></span>}
          <span class="tb-peek-said" role="status">{said && <><Icon name="check" size={13} /><span class="t">{said.text}</span></>}</span>
          {said?.undo && <button type="button" class="btn ghost sm" onClick={() => { const undo = said.undo; setSaid(null); undo?.(); }}>Undo</button>}
          <button type="button" class="btn sm" onClick={() => go({ app: w.app, view: def.detail?.view, params: def.detail?.params })}>Open {name}</button>
        </div>
      </div>
    </Popover>
  );
}
