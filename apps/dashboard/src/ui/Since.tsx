// Since you last looked: one line at the top of the Dashboard for somebody who comes back to their team after a while, only when
// something changed. It opens a short list, what waits for them first; a press on one goes to it. "All seen" puts it away. What
// counts is in core/sinceLooked.ts, what is remembered in sinceState.ts: on this device, and nobody else is told.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, useKeepFocus } from "@mini/kit";
import { lineWords, placeOf, type News } from "../core/sinceLooked";
import { since, type Here } from "../sinceState";
import type { Store } from "../store";
import { toBar } from "./ctx";
import { goTo } from "./goto";
import { audience, showsAll } from "./Redacted";

/** Lines before "Show all". */
const SHOWN = 8;

export function SinceTop({ store, here }: { store: Store; here: Here }) {
  const team = useMemo(() => since(store), [store]), parts = JSON.stringify(here);
  useEffect(() => { team.here.value = here; }, [team, parts]);
  useEffect(() => team.hold(), [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, news = showsAll("private") ? team.list(now) : [], look = team.look.value;
  const line = news.length && look ? lineWords(news.length, look.at, now) : "";
  // Said once for each time away.
  useEffect(() => { if (line) store.announce.value = `${line}.`; }, [look?.from, !line]);
  return line ? <List store={store} line={line} news={news} seen={() => team.seen()} /> : null;
}

function List({ store, line, news, seen }: { store: Store; line: string; news: News[]; seen: () => void }) {
  const [open, setOpen] = useState(false), [all, setAll] = useState(false);
  const box = useRef<HTMLElement>(null);
  // A line can go under the keyboard, when what it was about is taken back. The nearest one takes over, and after the last one the bar.
  useKeepFocus(box);
  useLayoutEffect(() => {
    const card = box.current;
    return () => { if (card?.contains(document.activeElement)) setTimeout(() => { const on = document.activeElement; if (!on || on === document.body) toBar(); }, 0); };
  }, []);
  const shown = all || news.length <= SHOWN + 1 ? news : news.slice(0, SHOWN), need = shown.filter((n) => n.need), rest = shown.filter((n) => !n.need);
  const press = (n: News) => void goTo(n.source, placeOf(n.id)).then((there) => { if (!there) store.say("That is not on your Dashboard any more.", "info"); });
  const group = (id: string, title: string, list: News[], both: boolean) => list.length > 0 && (
    <>
      {both && <h3 id={id} class="wu-h">{title}</h3>}
      <ul class="wu-lines" aria-labelledby={both ? id : "sl-title"}>{list.map((n) => <li key={`${n.source} ${n.id}`}><Line n={n} onPress={() => press(n)} /></li>)}</ul>
    </>
  );
  const both = need.length > 0 && rest.length > 0;
  return (
    <section ref={box} class="nt sl" aria-labelledby="sl-title" data-testid="since" data-mini-region="since" data-mini-region-label="Since you last looked">
      <h2 id="sl-title" class="sr">Since you last looked</h2>
      <div class="sl-head">
        <Button size="sm" kind="ghost" icon={open ? "down" : "right"} expanded={open} onClick={() => setOpen(!open)}>{line}</Button>
        <Button size="sm" kind="ghost" onClick={() => { seen(); store.announce.value = "All seen. Nobody is told."; toBar(); }}>All seen</Button>
      </div>
      {open && (
        <div class="nt-card sl-card">
          {group("sl-need", "Waiting for you", need, both)}
          {group("sl-rest", "Also changed", rest, both)}
          {shown.length < news.length && <span class="tt-all"><Button size="sm" kind="ghost" onClick={() => { setAll(true); box.current?.querySelectorAll<HTMLElement>(".sl-line")[shown.length - 1]?.focus(); }}>{`Show all ${news.length}`}</Button></span>}
        </div>
      )}
    </section>
  );
}

function Line({ n, onPress }: { n: News; onPress: () => void }) {
  return (
    <button type="button" class="wu-line sl-line" onClick={onPress}>
      <span class="sl-what">
        <span class="wu-line-t"><span class="sl-did">{n.who && <><bdi>{n.who}</bdi>{" "}</>}{n.did}</span> <bdi>{n.title}</bdi></span>
        {n.tail && <span class="sl-tail">{" "}<bdi>{n.tail}</bdi></span>}
      </span>
    </button>
  );
}
