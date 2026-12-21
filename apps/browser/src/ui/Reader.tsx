import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Segmented, Checkbox, Button, Range, Condensed, ZoomControl, ZoomRegion, frameHidden, type Condenser } from "@mini/kit";
import type { ZoomLevel } from "@mini/types";
import type { Article, Block } from "../core/reader";
import { anchorAll, articleTerms, echoesFor, highlightsFor, marksByBlock, runsOf } from "../core/highlights";
import { highlightStore, highlightsLoaded, jumpFor, loadHighlights, pendingJump, type HighlightPage } from "../highlights";
import { quietToast } from "../live";
import { HighlightBar, HighlightRail, jumpTo, useHighlightBar, type RailTab } from "./Highlights";

/**
 * `justify` (Typeset Reader): set text justified and hyphenated where the page says its language. On unless turned off.
 * `paged` (Typeset Reader): show the typeset article as pages (a book spread in a wide pane) instead of one scroll. Off unless
 * chosen; kept with the other Reader settings in the Browser's storage on this device, so each device remembers its own.
 */
export interface ReaderPrefs { font: "sans" | "serif" | "mono"; size: number; theme: "light" | "sepia" | "dark"; justify?: boolean; paged?: boolean }
export const DEFAULT_READER: ReaderPrefs = { font: "serif", size: 19, theme: "light" };
// Reader renders its own article title; source headings are subsections of it.
const SECTION_HEADINGS = ["h2", "h2", "h3", "h4", "h5", "h6"] as const;

/** One block's text, with the highlights in it drawn as marks. */
function text(b: Block, marks: ReturnType<typeof marksByBlock> | null, i: number) {
  const m = marks?.get(i);
  if (!m?.length) return b.text;
  return runsOf(b.text, m).map((r, k) => (r.id ? <mark key={k} class={`hl hl-${r.color}`} data-hl={r.id}>{r.text}</mark> : r.text));
}

/** Pinch to shorten (Labs): who shortens the article, and whether the tab is private (then it asks first). */
export interface ReaderZoom { condenser: Condenser; private: boolean }

/**
 * The Reader's article. With `zoom` (Labs, Pinch to shorten) a pinch shortens the article and a second one leaves one line;
 * highlights stay word for word in the short version. With `gather` (Labs, Gathered highlights, and never on a private tab)
 * the person can mark passages, and they gather in a rail beside the article. `onOpenPage` opens a highlight kept on another
 * page (in Reader, at the passage).
 */
export function ReaderView({ article, prefs, gather, onOpenPage, zoom, tab, position }: { article: Article & { url: string }; prefs: ReaderPrefs; gather?: HighlightPage; onOpenPage?(url: string, id?: string): void; zoom?: ReaderZoom; tab?: RailTab; position?: { top: number } }) {
  const scrollEl = useRef<HTMLElement>(null);
  const inEl = useRef<HTMLDivElement>(null);
  const headingEl = useRef<HTMLHeadingElement>(null);
  const tabId = tab?.id;
  const lengthVisit = useRef({ article, tabId, enabled: !!zoom });
  const frameBefore = inEl.current;
  const headingBefore = headingEl.current;
  const doc = frameBefore?.ownerDocument;
  const focused = doc?.activeElement;
  const lengthControl = focused?.closest(".reader-zoom");
  // Capture the actual focused length button before going back to ordinary Reader.
  const retiredLength = !zoom && lengthVisit.current.enabled && lengthVisit.current.article === article &&
    lengthVisit.current.tabId === tabId && focused?.matches("button") && lengthControl && frameBefore?.contains(lengthControl)
    ? focused : undefined;
  useLayoutEffect(() => {
    lengthVisit.current = { article, tabId, enabled: !!zoom };
    if (!retiredLength || retiredLength.isConnected || inEl.current !== frameBefore || headingEl.current !== headingBefore ||
        !headingBefore?.isConnected || headingBefore.closest('[hidden], [inert], [aria-hidden="true"]') ||
        !doc?.hasFocus() || frameHidden(doc) || doc.activeElement !== doc.body) return;
    headingBefore.focus({ preventScroll: true });
  });
  // Restore this visit before the explicit passage jump runs. A newly extracted visit starts at zero.
  useLayoutEffect(() => {
    if (position && scrollEl.current) scrollEl.current.scrollTop = position.top;
  }, [position]);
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
    if (!waiting || !loadedNow || pendingJump.peek() !== waiting) return;
    pendingJump.value = null;
    if (!jumpTo(inEl.current, waiting.id)) quietToast("That passage isn't on the page any more.");
  }, [waiting, loadedNow]);
  const scroller = useCallback(() => scrollEl.current, []);
  const [bar, closeBar] = useHighlightBar(scroller, article.blocks, colors, !!gather);
  useEffect(() => {
    const frame = inEl.current;
    if (!zoom || !frame || bar?.kind !== "selection") return;
    const retire = () => {
      // Only the shortened result removes the source blocks; the pending view still has them.
      if (frame.querySelector(".zoom-shrunk") && !frame.querySelector("[data-b]")) closeBar(bar);
    };
    const observer = new MutationObserver(retire);
    observer.observe(frame, { childList: true, subtree: true });
    retire();
    return () => observer.disconnect();
  }, [bar, closeBar, zoom]);
  const page = gather ? { ...gather, title: gather.title || article.title } : undefined;
  // Pinch to shorten: a new article starts in full. The text sent is the article's blocks; your highlights are kept word for word.
  // For a private tab the length choice opens a review, and Condensed rechecks consent for changed text.
  // For an ordinary tab that same choice can send immediately, so it belongs to the exact article.
  const lengthScope = zoom?.private ? article.url : article;
  const [length, setLength] = useState<{ scope: typeof lengthScope; level: ZoomLevel }>();
  const level = length?.scope === lengthScope ? length.level : "full";
  const revealJump = useRef<{ article: typeof article; id: string; current: () => boolean }>();
  const setLevel = (next: ZoomLevel) => {
    revealJump.current = undefined;
    setLength({ scope: lengthScope, level: next });
  };
  const revealHighlight = (id: string, current: () => boolean) => {
    if (!zoom || zoom.private || !gather || level === "full" || !inEl.current?.querySelector(".zoom-shrunk") ||
        !anchored.some(({ found, highlight }) => found && highlight.id === id)) return false;
    // Shortened words have no source highlight IDs. Restore the original blocks before jumping to the exact mark.
    revealJump.current = { article, id, current };
    setLength({ scope: lengthScope, level: "full" });
    return true;
  };
  useLayoutEffect(() => {
    const jump = revealJump.current;
    revealJump.current = undefined;
    if (!jump || jump.article !== article || !zoom || zoom.private || !gather || level !== "full" || !jump.current()) return;
    if (!jumpTo(inEl.current, jump.id)) quietToast("That passage isn't on the page any more.");
  }, [article, gather, level, zoom]);
  useEffect(() => setLength(undefined), [lengthScope, !!zoom]);
  const plain = useMemo(() => article.blocks.map((b) => b.text).join("\n\n"), [article.blocks]);
  const keep = useMemo(() => items.flatMap((h) => h.parts.map((p) => p.text)), [items]);
  const blocks = useMemo(() => article.blocks.map((b, i, all) => {
    switch (b.t) {
      case "h": {
        const Tag = SECTION_HEADINGS[b.level - 1] ?? "h2";
        return <Tag key={i} data-b={i}>{text(b, marks, i)}</Tag>;
      }
      case "quote": return <blockquote key={i} data-b={i}>{text(b, marks, i)}</blockquote>;
      case "code": return <pre key={i} data-b={i}>{text(b, marks, i)}</pre>;
      case "li": {
        const previous = all[i - 1];
        if (!b.listStart && previous?.t === "li" && previous.ordered === b.ordered) return null;
        const Tag = b.ordered ? "ol" : "ul";
        const children = [<li key={i} data-b={i}>{text(b, marks, i)}</li>];
        for (let j = i + 1; j < all.length; j++) {
          const item = all[j];
          if (item?.t !== "li" || item.listStart || item.ordered !== b.ordered) break;
          children.push(<li key={j} data-b={j}>{text(item, marks, j)}</li>);
        }
        return <Tag key={i}>{children}</Tag>;
      }
      default: return <p key={i} data-b={i}>{text(b, marks, i)}</p>;
    }
  }), [article.blocks, marks]);
  return (
    <article ref={scrollEl} class={`reader ${prefs.theme} ${prefs.font}${gather ? " gathered" : ""}`} aria-label={article.title}
      onScroll={position ? e => { position.top = e.currentTarget.scrollTop; } : undefined}>
      <div ref={inEl} class="reader-in" style={{ fontSize: prefs.size }}>
        <h1 ref={headingEl} class="rt" tabIndex={-1}>{article.title}</h1>
        <div class="rm">{[article.byline, article.siteName, `${article.minutes} min read`].filter(Boolean).join(" · ")}</div>
        {zoom ? (
          <>
            <div class="reader-zoom"><ZoomControl level={level} onLevel={setLevel} label="Article length" /></div>
            <ZoomRegion level={level} onLevel={setLevel} condenser={zoom.condenser} label="Article" target={scroller} announceLevel={false}>
              <Condensed key={article.url} text={plain} kind="article" outcomeLabel="Article" keep={keep} locked={zoom.private} lockedNote="This is a private tab. Shorten it with your model anyway?">{blocks}</Condensed>
            </ZoomRegion>
          </>
        ) : blocks}
      </div>
      {page && <HighlightRail page={page} articleRoot={() => inEl.current} articleText={article.text} echoes={echoes} onOpen={onOpenPage} tab={tab}
        onRevealHighlight={revealHighlight}
        items={anchored.map(({ highlight, parts, found }) => ({ id: highlight.id, color: highlight.color, parts: found ? parts : highlight.parts, found, ...(highlight.note ? { note: highlight.note } : {}) }))} />}
      {page && bar && <HighlightBar target={bar} page={page} onDone={closeBar} />}
    </article>
  );
}

/** `onRewrite` (Labs, The web, rewritten for you): offered only when the switch is on and the tab isn't private. */
export function ReaderControls({ prefs, onChange, onAsk, typeset, onRewrite }: { prefs: ReaderPrefs; onChange(p: ReaderPrefs): void; onAsk(): void; typeset?: boolean; onRewrite?(): void }) {
  const latest = useRef(prefs);
  useLayoutEffect(() => { latest.current = prefs; }, [prefs]);
  const change = (patch: Partial<ReaderPrefs>) => {
    latest.current = { ...latest.current, ...patch };
    onChange(latest.current);
  };
  const sw = (theme: ReaderPrefs["theme"], bg: string, label: string) => (
    <button type="button" class="swatch" aria-label={label} aria-pressed={prefs.theme === theme} style={{ background: bg }} onClick={() => change({ theme })} />
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)", padding: "var(--sp-2)", width: 268 }}>
      <div class="cap">Reader</div>
      <Segmented label="Font" value={prefs.font} onChange={(font) => change({ font })} items={[{ value: "sans", label: "Sans" }, { value: "serif", label: "Serif" }, { value: "mono", label: "Mono" }]} />
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
        <span style={{ fontSize: "var(--fs-meta)" }} aria-hidden="true">A</span>
        <Range ariaLabel="Text size" min={14} max={28} step={1} value={prefs.size} showValue={false} onInput={(size) => change({ size })} />
        <span style={{ fontSize: 17 }} aria-hidden="true">A</span>
      </div>
      <div style={{ display: "flex", gap: "var(--sp-25)" }}>{sw("light", "#ffffff", "Light")}{sw("sepia", "#f4ecd8", "Sepia")}{sw("dark", "#17171a", "Dark")}</div>
      {typeset && <Segmented label="Layout" value={prefs.paged ? "pages" : "scroll"} onChange={(v) => change({ paged: v === "pages" })} items={[{ value: "scroll", label: "Scroll" }, { value: "pages", label: "Pages" }]} />}
      {typeset && <Checkbox label="Justify text" sub="Hyphenated, where the page says its language" checked={prefs.justify !== false} onChange={(justify) => change({ justify })} />}
      {onRewrite && <Button size="sm" icon="wand" onClick={onRewrite}>Rewrite it for me</Button>}
      <Button size="sm" icon="agent" onClick={onAsk}>Ask the agent about this article</Button>
    </div>
  );
}

