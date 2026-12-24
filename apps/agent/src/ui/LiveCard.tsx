// One live card under an answer (Labs, core/liveCards.ts): the app's own widget with its rows, ticks and box, drawn by the kit as on the
// Dashboard. Its data goes from the host to the screen and nowhere else. Everything drawn has been through `mini.redactWidget`, at the
// level the sidebar uses, so while Presenting or locked it shows what the sidebar would, with nothing to press.
//
// It is read with `mini.widgets.read`, which answers from the host's cache unless the widget is due: after a press at once, and now and
// then while the page is in sight. Apps are not told of `widget.changed`, so a change made elsewhere shows within `LOOK_MS`.
import { AppIcon, Button, GlanceBody, HiddenBody, Icon, IconButton, RedactedBody, WidgetBody, WidgetSkeleton, WidgetStateLine, useCountdown, type WgData } from "@mini/kit";
import { isWidgetData } from "@mini/sdk";
import type { WidgetData, WidgetInfo, WidgetState } from "@mini/types";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { LiveCardRef } from "../core/liveCards";
import { openView } from "./common";
import type { Controller } from "./controller";
import { pressLive } from "./liveCardButtons";
import { appIconSrc } from "./stepIcons";

export const LOOK_MS = 15_000;
/** The host runs a widget at most once a second when asked to: a second look, in case the press came right after another. */
const FORCED_GAP_MS = 1_200;
const ROWS = 6;

function useWidget(c: Controller, card: LiveCardRef): { st?: WidgetState; failed: boolean; again: () => void } {
  const [st, setSt] = useState<WidgetState>(), [failed, setFailed] = useState(false);
  const alive = useRef(true), asked = useRef(0);
  const read = useCallback((force: boolean) => {
    const n = ++asked.current;
    void c.mini.widgets.read(card.app, card.widget, { ...(card.input ? { input: card.input } : {}), ...(force ? { force } : {}) }).then(
      (r) => { if (alive.current && n === asked.current) { setSt(r); setFailed(false); } },
      () => { if (alive.current && n === asked.current) setFailed(true); },
    );
  }, [c, card.app, card.widget]);
  useEffect(() => {
    alive.current = true;
    const look = () => { if (document.visibilityState !== "hidden" && c.mini.visible !== false) read(false); };
    look();
    const t = setInterval(look, LOOK_MS), off = c.mini.on("visibility", (v) => { if (v) look(); });
    document.addEventListener("visibilitychange", look);
    window.addEventListener("focus", look);
    return () => { alive.current = false; clearInterval(t); off(); document.removeEventListener("visibilitychange", look); window.removeEventListener("focus", look); };
  }, [c, read]);
  const again = useCallback(() => {
    read(true);
    setTimeout(() => { if (alive.current) read(true); }, FORCED_GAP_MS);
  }, [read]);
  return { st, failed, again };
}

/** Who may be looking changed (Presenting, locked): draw again. */
function useAudience(c: Controller): void {
  const [, set] = useState(0);
  useEffect(() => c.mini.on("audience", () => set((n) => n + 1)), [c]);
}

type Line = { title?: string; redacted?: boolean };
function Body({ c, card, info, data, again }: { c: Controller; card: LiveCardRef; info: WidgetInfo; data: WidgetData; again: () => void }) {
  useAudience(c);
  const now = useCountdown(data);
  const r = c.mini.redactWidget(now, info.privacy, "sidebar");
  const why = r.limitedBy === "locked" ? "locked" : "presenting";
  if (r.level === "full") {
    return <WidgetBody data={r.data as unknown as WgData} rows={ROWS} act={r.interactive ? {
      open: (t) => openView(c, { app: t.app, view: t.view ?? "main", params: t.params }),
      run: (a) => pressLive(c, card.app, a, again),
    } : undefined} />;
  }
  if (r.level === "redacted" && r.data) {
    const items = Array.isArray(r.data.items) ? (r.data.items as Line[]) : [];
    return <RedactedBody lines={items.length ? items.map((x) => (x.redacted || !x.title ? {} : { text: x.title })) : [{}, {}]} note={`Hidden while ${why}`} rows={ROWS} />;
  }
  return r.level === "glance" && r.glance?.text ? <GlanceBody text={r.glance.text} icon={r.glance.icon} tint={r.glance.tint} /> : <HiddenBody text={`Hidden while ${why}`} />;
}

export function LiveCard({ c, card, info, onRemove }: { c: Controller; card: LiveCardRef; /** What the app says of the widget; absent once it, or its app, is gone. */ info?: WidgetInfo; onRemove: () => void }) {
  const { st, failed, again } = useWidget(c, card);
  const data = st && isWidgetData(st.data) ? st.data : undefined;
  const title = info?.title ?? "A live card";
  // The answer above keeps the words as they were said; this says which of the two is the news.
  return (
    <section class="card ag-live" aria-label={`${title}, live`} data-testid="live-card">
      <div class="ag-live-head">
        {info ? <AppIcon src={appIconSrc(c.mini.hostUrl, card.app)} size={16} fallback="grid" /> : <Icon name="grid" size={16} />}
        <b>{title}</b>
        <span class="muted">{info ? "As it is now" : ""}</span>
        <IconButton icon="x" size={14} label={`Take ${title} out of the chat`} onClick={onRemove} />
      </div>
      {!info ? <div class="muted">The app this came from is not here now.</div>
        : data ? <Body c={c} card={card} info={info} data={data} again={again} />
        : failed || (st && !st.data && st.status !== "ok") ? <WidgetStateLine icon="warn" text="Mini could not read this just now." action={{ label: "Try again", onClick: again }} />
        : st ? <div class="muted">Nothing to show right now.</div> : <WidgetSkeleton />}
      {data && (failed || st?.status === "error") && <WidgetStateLine icon="clock" text="This may be out of date." action={{ label: "Try again", onClick: again }} />}
      {info && <div class="ag-live-foot"><Button size="sm" kind="ghost" onClick={() => openView(c, { app: card.app, view: info.detail?.view ?? "main", params: info.detail?.params })}>Open {info.appName}</Button></div>}
    </section>
  );
}
