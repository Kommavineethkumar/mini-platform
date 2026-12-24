// The outline itself: a tree with one Tab stop, of which only the rows in view are in the page.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Button, Icon } from "../components";
import { isLink } from "./jsonHints";
import { CLIP, Inside, type JsonMark, Lit, Mark, Simple, spoken, TimeHint } from "./jsonParts";
import { holds, isTwice, jsonKind, type JsonTree, keyOf, rowOf, textOf } from "./jsonTree";
import type { Outline } from "./outline";
import { useRowHeight, useRowWindow } from "./rowWindow";

/** A text shown whole stops here: Copy value has the rest. */
const WHOLE_MAX = 100_000;
/** With `wrap`, texts longer than this get lines of their own. */
const WRAP_FROM = 48;

export interface RowsProps {
  o: Outline;
  id: string;
  label: string;
  words: string;
  /** The found row the person is at, or -1. */
  hit: number;
  wrap: boolean;
  marks: { on: Map<number, JsonMark>; bad: Map<number, number> };
  fits(node: number): boolean;
  pickLabel?: string;
  onPick?(node: number): void;
  onLink?(url: string): void;
  onTable(node: number): void;
  onCopy(what: "value" | "path"): void;
  onFind(): void;
  /** Something in `o` changed. */
  onChange(): void;
  /** Bring the person's row into view: a new number each time it is asked for. */
  come: number;
  focusSoon: { current: boolean };
}

const isLong = (t: JsonTree, node: number): boolean => jsonKind(t, node) === "string" && t.end[node] - t.start[node] > CLIP + 2;

export function JsonRows(p: RowsProps) {
  const { o, id } = p, t = o.t;
  const box = useRef<HTMLDivElement>(null), probe = useRef<HTMLSpanElement>(null);
  const rowH = useRowHeight(probe);
  const rows = o.rows, tall = o.tall(rowH);
  const win = useRowWindow(box, rows.length, rowH, tall);
  const isWhole = (node: number) => o.whole.has(node) || (p.wrap && jsonKind(t, node) === "string" && t.end[node] - t.start[node] > WRAP_FROM);

  const last = useRef(p.come);
  // First shown, the scroll starts where the person's row is (back from the table, say).
  useLayoutEffect(() => { if (o.sel !== t.root) win.reveal(rowOf(o.rows, o.sel), true); if (p.focusSoon.current) { p.focusSoon.current = false; box.current?.focus({ preventScroll: true }); } }, []);
  useLayoutEffect(() => { if (last.current === p.come) return; last.current = p.come; win.reveal(rowOf(o.rows, o.sel), true); }, [p.come]);

  // The rows shown whole are as tall as their words: measured once drawn, and what is in view stays where it is.
  const change = useRef(p.onChange); change.current = p.onChange;
  const measure = () => {
    const el = box.current;
    if (!el) return;
    let moved = 0, any = false;
    for (const row of el.querySelectorAll<HTMLElement>("[data-tall]")) {
      const node = Number(row.dataset.n), h = Math.ceil(row.getBoundingClientRect().height), was = o.heights.get(node) ?? rowH;
      if (Math.abs(h - was) < 1) continue;
      if (row.offsetTop + was <= el.scrollTop) moved += h - was;
      o.heights.set(node, h); any = true;
    }
    if (!any) return;
    if (moved) el.scrollTop += moved;
    change.current();
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const go = (row: number) => { const r = Math.max(0, Math.min(o.rows.length - 1, row)); o.sel = o.rows[r]; p.onChange(); win.reveal(r); };
  const setWhole = (node: number) => { if (o.whole.delete(node)) o.heights.delete(node); else o.whole.add(node); p.onChange(); };
  /** What Enter and a press do. */
  const act = (node: number) => { if (holds(t, node)) { o.toggle(node); p.onChange(); } else if (isLong(t, node) && !p.wrap) setWhole(node); };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || (e.target as Element).closest("button")) return;
    const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    let done = true;
    if (mod && !e.altKey && key === "c") { if (!e.shiftKey && String(getSelection())) return; p.onCopy(e.shiftKey ? "path" : "value"); }
    else if (mod && !e.altKey && !e.shiftKey && key === "f") p.onFind();
    else if (mod && e.key === "Enter" && p.onPick) p.onPick(o.sel);
    else if (e.altKey || mod) return;
    else {
      const at = rowOf(rows, o.sel), node = o.sel, held = holds(t, node) && t.count[node] > 0;
      switch (e.key) {
        case "ArrowDown": go(at + 1); break;
        case "ArrowUp": go(at - 1); break;
        case "PageDown": go(at + win.page); break;
        case "PageUp": go(at - win.page); break;
        case "Home": go(0); break;
        case "End": go(rows.length - 1); break;
        case "ArrowRight": if (held && !o.open[node]) { o.toggle(node, true); p.onChange(); } else if (held) go(at + 1); break;
        case "ArrowLeft": if (held && o.open[node]) { o.toggle(node, false); p.onChange(); } else if (node !== t.root) go(rowOf(rows, t.parent[node])); break;
        case "*": o.openBeside(); p.onChange(); win.reveal(rowOf(o.rows, o.sel)); break;
        case "/": p.onFind(); break;
        case "Enter": case " ": act(node); break;
        default: done = false;
      }
    }
    if (done) { e.preventDefault(); e.stopPropagation(); }
  };
  const onClick = (e: MouseEvent) => {
    const el = e.target as Element, row = el.closest<HTMLElement>("[data-n]");
    if (!row || el.closest("button")) return;
    const node = Number(row.dataset.n), picking = String(getSelection()) !== "";
    if (picking && !el.closest(".jv-chev")) return; // they are selecting words to copy
    o.sel = node;
    if (holds(t, node)) o.toggle(node);
    p.onChange();
  };

  const drawn = [];
  for (let r = win.from; r < win.to; r++) {
    const node = rows[r], on = node === o.sel, held = holds(t, node), open = held && o.open[node] === 1, whole = !held && isWhole(node);
    const key = keyOf(t, node), up = t.parent[node], twice = isTwice(t, node);
    let depth = 0;
    for (let q = node; q !== t.root; q = t.parent[q]) depth++;
    const mark = p.marks.on.get(node), bad = held && !open ? p.marks.bad.get(node) ?? 0 : 0;
    const words = p.words, link = !held && p.onLink && t.end[node] - t.start[node] < 2100 && jsonKind(t, node) === "string" && isLink(textOf(t, node)) ? textOf(t, node) : "";
    const tab = on ? 0 : -1;
    drawn.push(
      // biome-ignore lint/a11y/useFocusableInteractive: the tree is the one Tab stop and names its row with aria-activedescendant
      <div key={node} id={`${id}-${node}`} role="treeitem" class="jv-row" data-n={node} data-tall={whole ? "" : undefined} data-hit={node === p.hit ? "" : undefined} aria-selected={on} aria-level={depth + 1}
        aria-expanded={held && t.count[node] ? open : undefined} aria-posinset={node === t.root ? 1 : t.order[node] + 1} aria-setsize={node === t.root ? 1 : t.count[up]} aria-label={spoken(t, node, mark, twice)}
        style={{ top: win.top(r), minHeight: rowH, "--jv-d": Math.min(depth, 12), "--jv-deep": Math.max(0, depth - 12) }}>
        <span class="jv-chev" aria-hidden="true">{held && t.count[node] > 0 && <Icon name="right" size={12} />}</span>
        <span class="jv-main">
          {node !== t.root && (key !== null ? <span class="jv-key" title={key.length > 32 ? key : undefined}><Lit text={key} words={words} /></span> : <span class="jv-key jv-at">{up === 0 ? t.order[node] + 1 : t.order[node]}</span>)}
          {held ? <Inside t={t} node={node} open={open} words={words} />
            : whole ? <span class="jv-v jv-string jv-whole"><Lit text={textOf(t, node, WHOLE_MAX)} words={words} />{t.end[node] - t.start[node] > WHOLE_MAX + 2 && <span class="jv-count"> The first {WHOLE_MAX.toLocaleString("en-US")} characters. Copy value has all of it.</span>}</span>
              : link ? <span class="jv-link"><Simple t={t} node={node} words={words} /></span> : <Simple t={t} node={node} words={words} />}
          {!held && <TimeHint t={t} node={node} />}
          {twice && <span class="jv-twice" title="This name is written more than once here. Most programs read only the last one."><Icon name="warn" size={12} />Same name twice</span>}
          {mark && <Mark mark={mark} />}
          {bad > 0 && <Mark mark={{ tone: "bad", text: `${bad.toLocaleString("en-US")} inside` }} />}
        </span>
        <span class="jv-acts" data-stay={held && open && t.count[node] > 1 ? "" : undefined}>
          {held && p.fits(node) && <Button size="sm" kind="ghost" icon="grid" tabIndex={tab} onClick={() => p.onTable(node)}>Show as table</Button>}
          {isLong(t, node) && !p.wrap && <Button size="sm" kind="ghost" tabIndex={tab} onClick={() => { o.sel = node; setWhole(node); }}>{whole ? "Show less" : "Show all"}</Button>}
          {link && <Button size="sm" kind="ghost" tabIndex={tab} onClick={() => p.onLink?.(link)}>Open link</Button>}
          {p.onPick && <Button size="sm" kind="ghost" class="jv-pick" tabIndex={tab} onClick={() => { o.sel = node; p.onChange(); p.onPick?.(node); }}>{p.pickLabel}</Button>}
        </span>
      </div>,
    );
  }
  const row = rowOf(rows, o.sel);
  return <>
    <span ref={probe} class="jv-probe" aria-hidden="true" />
    <div ref={box} class="jv-box" role="tree" tabIndex={0} aria-label={p.label} aria-activedescendant={row >= win.from && row < win.to ? `${id}-${o.sel}` : undefined} onKeyDown={onKeyDown} onClick={onClick}>
      <div class="jv-in" role="presentation" style={{ height: win.height }}>{drawn}</div>
    </div>
  </>;
}
