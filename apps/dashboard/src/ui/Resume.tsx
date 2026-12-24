// "Where was I" in the greeting (core/resume.ts): one line and one press for the place most worth going back to, and a small menu with the
// others. It stands beside the date, where there was nothing, and is not there at all when there is nothing to go back to, or while
// someone else may be looking.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { AppIcon, Icon, Popover, ago } from "@mini/kit";
import { normalizeWidgetData } from "../core/data";
import { CUT_ACTION, RESUME_SOURCES, cutShort, placesBack, type Resume as Place, type ResumeKind } from "../core/resume";
import type { WidgetData } from "../core/types";
import { useStore } from "./ctx";
import { pinShown } from "./PinTiles";

const AGAIN_MS = 2 * 60_000, MENU_WIDTH = 320;
const sayOf = (p: Place): string => [p.say, p.time ? ago(p.time).toLowerCase() : ""].filter(Boolean).join(", ");

export function Resume() {
  const store = useStore(), now = store.minute.value;
  const [read, setRead] = useState<{ ws: string; list: { k: ResumeKind; app: string; data: WidgetData | null }[]; cut?: unknown }>({ ws: "", list: [] });
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const ws = store.workspace(), hidden = store.hiddenSince.value !== null, decls = store.decls.value;
  useEffect(() => {
    if (hidden) return;
    let on = true;
    // Each on its own: an app that is missing, slow or failing takes nothing from the others.
    const cut = decls.some((w) => w.appId === "dev.mini.focus") ? store.readOther(CUT_ACTION, {}).catch(() => null) : null;
    void Promise.all(RESUME_SOURCES.map(async (s) => {
      const d = decls.find((w) => w.appId === s.app && w.id === s.widget);
      return { k: s.k, app: s.app, data: d ? await store.readApp(d, undefined).then((x) => normalizeWidgetData(x), () => null) : null };
    })).then(async (list) => { const c = await cut; if (on) setRead({ ws, list, cut: c }); });
    return () => { on = false; };
  }, [ws, hidden, decls, Math.floor(now / AGAIN_MS)]);
  const written = store.captures.list;
  const places = useMemo(() => (read.ws === ws ? placesBack(read.list, now, new Set(written.flatMap((c) => (c.id ? [c.id] : []))), cutShort(read.cut, now)) : []), [read, ws, now, written]);
  const [first, ...others] = places;
  if (!first || !pinShown()) return null;
  const say = sayOf(first);
  const close = (back: boolean) => { setAt(null); if (back) more.current?.focus(); };
  return (
    <span class="g-backs">
      <button type="button" class="g-back" onClick={() => store.open(first.open)} title={`Back to ${first.title}`}>
        <AppIcon src={store.host.appIconUrl(first.app)} size={16} fallback="history" />
        <span class="g-back-t">Back to <b>{first.title}</b></span>
        {say && <span class="g-back-s">{say}</span>}
        <Icon name="right" size={12} />
      </button>
      {others.length > 0 && (
        <button type="button" class="g-back g-back-more" ref={more} aria-haspopup="menu" aria-expanded={!!at} aria-label="Other places to go back to" title="Other places to go back to"
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(at ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 }); }}>
          <Icon name="down" size={12} />
        </button>
      )}
      {at && (
        <Popover x={at.x} y={at.y} width={MENU_WIDTH} label="Go back to" onClose={() => close(false)}>
          {others.map((p) => (
            <button key={p.k} type="button" role="menuitem" class="mi g-place" onClick={() => { close(false); store.open(p.open); }}>
              <AppIcon src={store.host.appIconUrl(p.app)} size={18} fallback="history" />
              <span class="li-tx"><span class="li-t" dir="auto">{p.title}</span><span class="li-s">{sayOf(p)}</span></span>
            </button>
          ))}
        </Popover>
      )}
    </span>
  );
}
