// For whoever was thanked: one calm card above the check-in form, the first time they are here after it. It counts as seen once it was
// on the screen, stays for that visit, and does not come back. See newsFor() in highlights.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, IconButton, KindTile, LinkButton } from "@mini/kit";
import { LINE_SEEN_MS } from "./CatchUpLine";
import { heart, star } from "./highlightGlyphs";
import { newsTitle } from "./highlights";
import type { Highlights } from "./useHighlights";
import "./highlights.css";

const FIRST = 3;
export function ThanksCard({ good, visible, onOpen, onClose }: { good: Highlights; visible: boolean; onOpen(): void; onClose(): void }) {
  const { news } = good, box = useRef<HTMLElement>(null), seen = useRef(good.seen), [all, setAll] = useState(false), count = news.length;
  seen.current = good.seen;
  useEffect(() => {
    if (!count || !visible || !box.current) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (on: boolean) => { clearTimeout(timer); if (on) timer = setTimeout(() => seen.current(), LINE_SEEN_MS); };
    if (typeof IntersectionObserver !== "function") { arm(true); return () => clearTimeout(timer); }
    const watch = new IntersectionObserver(list => arm(!!list.at(-1)?.isIntersecting));
    watch.observe(box.current);
    return () => { clearTimeout(timer); watch.disconnect(); };
  }, [count, visible]);
  const title = newsTitle(news), thanked = news.some(n => n.thanks.length);
  const rows = news.flatMap(n => [...n.thanks.map(t => ({ n, t, key: t.entry, text: t.text })), ...(n.thanks.length ? [] : n.marks.slice(0, 1).map(t => ({ n, t, key: t.entry, text: "" })))]);
  const shown = all ? rows : rows.slice(0, FIRST);
  return <>
    <span class="sr-only" role="status">{title}</span>
    {count > 0 && <section class="lab-card hl-news" ref={box} aria-label={title}>
      <div class="hl-news-head"><KindTile glyph={thanked ? heart : star} tone={thanked ? "pink" : "amber"} /><h2>{title}</h2><IconButton icon="x" label="Dismiss" size={14} onClick={() => { good.putAway(); onClose(); }} /></div>
      <ul class="hl-news-list">{shown.map(({ n, t, key, text }) => <li key={key}>
        <Avatar name={t.name} size={22} />
        <div class="hl-said">{text ? <><p class="hl-text" dir="auto">“{text}”</p><p class="muted lab-small">{t.name}{n.moment.line && <>, for <span dir="auto">{n.moment.line}</span></>}</p></>
          : <p class="hl-by"><strong>{t.name}</strong>{n.thanks.length ? " says thank you" : " marked"}{n.moment.line ? <>{n.thanks.length ? " for " : " "}<span class="hl-for" dir="auto">{n.moment.line}</span></> : " for your check-in"}</p>}</div>
      </li>)}</ul>
      <div class="actions">{rows.length > FIRST && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${rows.length - FIRST} more`}</Button>}
        <LinkButton onClick={onOpen}>See all highlights</LinkButton></div>
    </section>}
  </>;
}
