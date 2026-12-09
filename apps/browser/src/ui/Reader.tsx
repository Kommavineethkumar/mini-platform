import { useCallback, useEffect, useMemo, useRef } from "preact/hooks";
import { Segmented, Checkbox, Button } from "@mini/kit";
import type { Article, Block } from "../core/reader";
import { anchorAll, articleTerms, echoesFor, highlightsFor, marksByBlock, runsOf } from "../core/highlights";
import { highlightStore, highlightsLoaded, jumpFor, loadHighlights, pendingJump, type HighlightPage } from "../highlights";
import { quietToast } from "../live";
import { HighlightBar, HighlightRail, jumpTo, useHighlightBar } from "./Highlights";

/** `justify` (Typeset Reader): set text justified and hyphenated where the page says its language. On unless turned off. */
export interface ReaderPrefs { font: "sans" | "serif" | "mono"; size: number; theme: "light" | "sepia" | "dark"; justify?: boolean }
export const DEFAULT_READER: ReaderPrefs = { font: "serif", size: 19, theme: "light" };

/** One block's text, with the highlights in it drawn as marks. */
function text(b: Block, marks: ReturnType<typeof marksByBlock> | null, i: number) {
  const m = marks?.get(i);
  if (!m?.length) return b.text;
  return runsOf(b.text, m).map((r, k) => (r.id ? <mark key={k} class={`hl hl-${r.color}`} data-hl={r.id}>{r.text}</mark> : r.text));
}

/**
 * The Reader's article. With `gather` (Labs, Gathered highlights, and never on a private tab) the person can mark passages, and
 * they gather in a rail beside the article. `onOpenPage` opens a highlight kept on another page (in Reader, at the passage).
 */
export function ReaderView({ article, prefs, gather, onOpenPage }: { article: Article & { url: string }; prefs: ReaderPrefs; gather?: HighlightPage; onOpenPage?(url: string, id: string): void }) {
  const scrollEl = useRef<HTMLDivElement>(null);
  const inEl = useRef<HTMLDivElement>(null);
  useEffect(() => { if (gather) void loadHighlights(); }, [!!gather]);
  const store = highlightStore.value;
  const items = useMemo(() => (gather ? highlightsFor(store, article.url) : []), [store, article.url, !!gather]);
  const anchored = useMemo(() => (gather ? anchorAll(article.blocks, items) : []), [!!gather, article.blocks, items]);
  const marks = useMemo(() => (gather ? marksByBlock(anchored) : null), [anchored, !!gather]);
  const colors = useMemo(() => new Map(items.map((h) => [h.id, h.color])), [items]);
  const terms = useMemo(() => (gather ? articleTerms(article) : null), [!!gather, article]);
  const echoes = useMemo(() => (gather && terms ? echoesFor(store, article.url, terms) : []), [store, terms, article.url, !!gather]);
  // A passage opened from another page's rail: once the kept highlights are read and drawn, scroll to it and let it glow.
  const loadedNow = highlightsLoaded.value;
  const waiting = gather ? jumpFor(article.url) : null;
  useEffect(() => {
    if (!waiting || !loadedNow) return;
    pendingJump.value = null;
    if (!jumpTo(inEl.current, waiting)) quietToast("That passage isn't on the page any more.");
  }, [waiting, loadedNow]);
  const scroller = useCallback(() => scrollEl.current, []);
  const [bar, closeBar] = useHighlightBar(scroller, article.blocks, colors, !!gather);
  const page = gather ? { ...gather, title: gather.title || article.title } : undefined;
  return (
    <div ref={scrollEl} class={`reader ${prefs.theme} ${prefs.font}${gather ? " gathered" : ""}`} role="article" aria-label={article.title}>
      <div ref={inEl} class="reader-in" style={{ fontSize: prefs.size }}>
        <h1 class="rt">{article.title}</h1>
        <div class="rm">{[article.byline, article.siteName, `${article.minutes} min read`].filter(Boolean).join(" · ")}</div>
        {article.blocks.map((b, i) => {
          switch (b.t) {
            case "h": return b.level <= 2 ? <h2 key={i} data-b={i}>{text(b, marks, i)}</h2> : <h3 key={i} data-b={i}>{text(b, marks, i)}</h3>;
            case "quote": return <blockquote key={i} data-b={i}>{text(b, marks, i)}</blockquote>;
            case "code": return <pre key={i} data-b={i}>{text(b, marks, i)}</pre>;
            case "li": return <ul key={i}><li data-b={i}>{text(b, marks, i)}</li></ul>;
            default: return <p key={i} data-b={i}>{text(b, marks, i)}</p>;
          }
        })}
      </div>
      {page && <HighlightRail page={page} articleRoot={() => inEl.current} articleText={article.text} echoes={echoes} onOpen={onOpenPage}
        items={anchored.map(({ highlight, parts, found }) => ({ id: highlight.id, color: highlight.color, parts: found ? parts : highlight.parts, found, ...(highlight.note ? { note: highlight.note } : {}) }))} />}
      {page && bar && <HighlightBar target={bar} page={page} onDone={closeBar} />}
    </div>
  );
}

export function ReaderControls({ prefs, onChange, onAsk, typeset }: { prefs: ReaderPrefs; onChange(p: ReaderPrefs): void; onAsk(): void; typeset?: boolean }) {
  const sw = (theme: ReaderPrefs["theme"], bg: string, label: string) => (
    <button type="button" class="swatch" aria-label={label} aria-pressed={prefs.theme === theme} style={{ background: bg }} onClick={() => onChange({ ...prefs, theme })} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2)", width: 268 }}>
      <div class="cap">Reader</div>
      <Segmented label="Font" value={prefs.font} onChange={(font) => onChange({ ...prefs, font })} items={[{ value: "sans", label: "Sans" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span style={{ fontSize: "var(--fs-meta)" }} aria-hidden="true">A</span>
        <input class="rng" type="range" min={14} max={28} step={1} value={prefs.size} aria-label="Text size" onInput={(e) => onChange({ ...prefs, size: Number((e.target as HTMLInputElement).value) })} />
        <span style={{ fontSize: 17 }} aria-hidden="true">A</span>
      </div>
      <div style={{ display: "flex", gap: "var(--sp-25)" }}>{sw("light", "#ffffff", "Light")}{sw("sepia", "#f4ecd8", "Sepia")}{sw("dark", "#17171a", "Dark")}</div>
      {typeset && <Checkbox label="Justify text" sub="Hyphenated, where the page says its language" checked={prefs.justify !== false} onChange={(justify) => onChange({ ...prefs, justify })} />}
      <Button size="sm" icon="agent" onClick={onAsk}>Ask the agent about this article</Button>
    </div>
  );
}

