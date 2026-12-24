// "Where was I" in the greeting (core/resume.ts): one line and one press, never more than one thing. It stands beside the date, where
// there was nothing, and is not there at all when there is nothing to go back to, or while someone else may be looking.
import { useEffect, useMemo, useState } from "preact/hooks";
import { AppIcon, Icon, ago } from "@mini/kit";
import { normalizeWidgetData } from "../core/data";
import { RESUME_SOURCES, whereWasI, type ResumeKind } from "../core/resume";
import type { WidgetData } from "../core/types";
import { useStore } from "./ctx";
import { pinShown } from "./PinTiles";

const AGAIN_MS = 2 * 60_000;

export function Resume() {
  const store = useStore(), now = store.minute.value;
  const [read, setRead] = useState<{ ws: string; list: { k: ResumeKind; app: string; data: WidgetData | null }[] }>({ ws: "", list: [] });
  const ws = store.workspace(), hidden = store.hiddenSince.value !== null, decls = store.decls.value;
  useEffect(() => {
    if (hidden) return;
    let on = true;
    // Each on its own: an app that is missing, slow or failing takes nothing from the others.
    void Promise.all(RESUME_SOURCES.map(async (s) => {
      const d = decls.find((w) => w.appId === s.app && w.id === s.widget);
      return { k: s.k, app: s.app, data: d ? await store.readApp(d, undefined).then((x) => normalizeWidgetData(x), () => null) : null };
    })).then((list) => { if (on) setRead({ ws, list }); });
    return () => { on = false; };
  }, [ws, hidden, decls, Math.floor(now / AGAIN_MS)]);
  const written = store.captures.list;
  const found = useMemo(() => (read.ws === ws ? whereWasI(read.list, now, new Set(written.flatMap((c) => (c.id ? [c.id] : [])))) : undefined), [read, ws, now, written]);
  if (!found || !pinShown()) return null;
  const say = [found.say, found.time ? ago(found.time).toLowerCase() : ""].filter(Boolean).join(", ");
  return (
    <button type="button" class="g-back" onClick={() => store.open(found.open)} title={`Back to ${found.title}`}>
      <AppIcon src={store.host.appIconUrl(found.app)} size={16} fallback="history" />
      <span class="g-back-t">Back to <b>{found.title}</b></span>
      {say && <span class="g-back-s">{say}</span>}
      <Icon name="right" size={12} />
    </button>
  );
}
