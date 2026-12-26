import { mini } from "@mini/sdk";
import { Segmented } from "@mini/kit";
import { cloneElement, h, type ComponentChildren, type VNode } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { formatBytes } from "../core";
import { parentPath, pathSafety } from "../policy";
import { type Block, type Inline, type ListItem, type LinkTo, lineOf, parsePage, plain, resolveFrom } from "./markdown";
import { pictureMime } from "./pictures";
import { SHELL_BLOCK, type PutCommand, ShellBlockTools, isShellBlock } from "@mini/kit/src/shellBlock";
import { copyText } from "../copyText";
import { putCommandIn } from "../handoff/rows";
import { usePicture } from "./usePicture";
import "./previews.css";

type Look = "page" | "text";
/** The look chosen last, kept for as long as Files is open: someone reading raw text goes on reading raw text. */
let look: Look = "page";
/** A longer text than this opens as text: laying out a whole book takes a moment, so that waits for the press on Page. */
const LONG = 200_000;

/** What a page's links and pictures do. `file` answers null for a path Files would not open. */
type Links = { file: (path: string) => string | null; follow: (to: LinkTo) => void; put?: PutCommand; /** Ticks the task on this line of the file, or takes the tick away. */ tick?: (line: number, done: boolean) => void };

function PagePicture({ path, alt }: { path: string; alt: string }) {
  const [state, undrawable] = usePicture(path, undefined, { small: true });
  if (state.kind === "ready") return <img class="pv-inline" src={state.url} alt={alt} onError={undrawable} />;
  return <span class="pv-nopic">{state.kind === "waiting" ? "Reading picture…" : `${alt || path} (picture not shown)`}</span>;
}

/** `h` for a tag name chosen at run time. */
const el = h as unknown as (type: string, props: Record<string, unknown> | null, children: ComponentChildren) => VNode;

function inline(nodes: Inline[], links: Links): ComponentChildren[] {
  return nodes.map((n) => {
    if (typeof n === "string") return n;
    switch (n.t) {
      case "code": return <code>{n.text}</code>;
      case "br": return <br />;
      case "image": {
        const path = links.file(n.path);
        return path && pictureMime(path) ? <PagePicture path={path} alt={n.alt} /> : n.alt;
      }
      case "link": {
        const { to } = n, children = inline(n.children, links);
        if ("web" in to) return <a href={to.web} title={to.web} target="_blank" rel="noopener noreferrer" onClick={(e) => { e.preventDefault(); links.follow(to); }}>{children}</a>;
        // A heading or a file is a place inside Files, not an address, so it is a button that reads as a link.
        if ("file" in to && !links.file(to.file)) return <>{children}</>;
        return <button type="button" class="pv-link" title={"file" in to ? to.file : undefined} onClick={() => links.follow(to)}>{children}</button>;
      }
      default: return el(n.t, null, inline(n.children, links));
    }
  });
}

function item(it: ListItem, links: Links): VNode {
  const body = it.children.map((b, i) => (i === 0 && b.t === "para" ? inline(b.children, links) : block(b, links)));
  if (it.checked === undefined) return <li data-line={lineOf(it)}>{body}</li>;
  const { checked, line } = it, { tick } = links, first = it.children[0];
  const box = tick && line !== undefined
    // The box shows what the file says: it changes once the file has.
    ? <input type="checkbox" checked={checked} aria-label={(first?.t === "para" && plain(first.children).trim()) || "Task"} onClick={(e) => { e.preventDefault(); tick(line, !checked); }} />
    : <input type="checkbox" checked={checked} disabled aria-label={checked ? "Done" : "Not done"} />;
  return <li class={`task${checked ? " done" : ""}`} data-line={line}>{box}<div>{body}</div></li>;
}

/** With the line of the file it begins on, so that Edit can open at what is on top (write/place.ts). */
const block = (b: Block, links: Links): VNode => cloneElement(laid(b, links), { "data-line": lineOf(b) });
function laid(b: Block, links: Links): VNode {
  switch (b.t) {
    case "heading": return el(`h${b.level}`, b.id ? { "data-heading": b.id, tabIndex: -1 } : null, inline(b.children, links));
    case "para": return <p>{inline(b.children, links)}</p>;
    case "code": {
      const pre = <pre data-lang={b.lang || undefined}><code>{b.text}</code></pre>;
      return links.put && isShellBlock(b.text, b.lang) ? <div class={SHELL_BLOCK}>{pre}<ShellBlockTools code={b.text} lang={b.lang} put={links.put} copy={copyText} /></div> : pre;
    }
    case "quote": return <blockquote>{b.children.map((c) => block(c, links))}</blockquote>;
    case "rule": return <hr />;
    case "list": return el(b.ordered ? "ol" : "ul", b.ordered && b.start !== 1 ? { start: b.start } : null, b.items.map((it) => item(it, links)));
    case "table": return <div class="pv-table"><table>
      <thead><tr>{b.head.map((c, i) => <th key={i} scope="col" style={{ textAlign: b.align[i] }}>{inline(c, links)}</th>)}</tr></thead>
      <tbody>{b.rows.map((r, ri) => <tr key={ri} data-line={(lineOf(b) ?? 0) + 2 + ri}>{r.map((c, i) => <td key={i} style={{ textAlign: b.align[i] }}>{inline(c, links)}</td>)}</tr>)}</tbody>
    </table></div>;
  }
}

/** The raw text, with each heading's line in its own span so the outline can go to it. The text itself is unchanged. */
function rawParts(text: string, at: { id: string; line: number }[]): ComponentChildren[] {
  if (!at.length) return [text];
  const lines = text.split(/(?<=\r\n|\r(?!\n)|\n)/), out: ComponentChildren[] = [];
  let from = 0;
  for (const { id, line } of at) {
    if (line > from) out.push(lines.slice(from, line).join(""));
    out.push(<span key={id} data-heading={id} tabIndex={-1}>{lines[line]}</span>);
    from = line + 1;
  }
  out.push(lines.slice(from).join(""));
  return out;
}

/**
 * A Markdown file laid out as a page, with the raw text one press away. The page is made of ordinary elements, never of HTML from
 * the file. `openFile` opens another file of the workspace the page was read in. With a `bar` of its own (foldernote/) it is only the page.
 * With `onTick` the boxes of its tasks can be pressed. Without `openFile` the page is a copy from elsewhere (shelf/): its links to files are plain words and its pictures their descriptions.
 */
export function PageView({ path, text, size, openFile, onTick, bar }: { path: string; text: string; size: number; openFile?: (path: string) => void; onTick?: (line: number, done: boolean) => void; bar?: ComponentChildren }) {
  const only = !!bar || !openFile;
  const [shown, setShown] = useState<Look>(only ? "page" : text.length > LONG ? "text" : look);
  const root = useRef<HTMLDivElement>(null);
  const page = useMemo(() => parsePage(text), [text]);
  /** The heading at the top of the view, so changing the look keeps the place. */
  const keep = useRef<string>();
  const heads = () => [...(root.current?.querySelectorAll<HTMLElement>("[data-heading]") ?? [])];
  const go = (id: string, focus = true) => {
    const el = heads().find((node) => node.dataset.heading === id);
    if (!el) return false;
    el.scrollIntoView({ block: "start" });
    if (focus) el.focus({ preventScroll: true });
    return true;
  };
  useLayoutEffect(() => { const id = keep.current; keep.current = undefined; if (id) go(id, false); }, [shown]);
  const choose = (next: Look) => {
    const box = root.current?.querySelector(".pv-scroll"), top = box?.getBoundingClientRect().top ?? 0;
    if (box && box.scrollTop > 0) keep.current = heads().filter((node) => node.getBoundingClientRect().top <= top + 24).at(-1)?.dataset.heading;
    look = next;
    setShown(next);
  };
  const latest = useRef(openFile), ticking = useRef(onTick), canTick = !!onTick;
  latest.current = openFile;
  ticking.current = onTick;
  const body = useMemo(() => {
    if (shown === "text") return <pre class="markdown">{rawParts(text, page.outline)}</pre>;
    const folder = parentPath(path);
    const links: Links = {
      // A page of the workspace has a folder to run its commands in; a copy from elsewhere (no `openFile`) does not.
      ...(latest.current ? { put: (command: string, steps: string) => putCommandIn(folder, command, steps) } : {}),
      ...(canTick ? { tick: (line: number, done: boolean) => ticking.current?.(line, done) } : {}),
      file: (p) => { const to = latest.current ? resolveFrom(folder, p) : null; return to && !pathSafety(to).blocked ? to : null; },
      follow: (to) => {
        if ("web" in to) {
          void mini.intents.send({ intent: "open.url", data: { url: to.web } })
            .then((r) => { if (!r.ok && r.status === "error" && r.error) mini.ui.toastError(r.error.message); }).catch(() => {});
        } else if ("heading" in to) {
          let id = to.heading;
          try { id = decodeURIComponent(id); } catch { /* as written */ }
          if (!go(id.toLowerCase())) mini.ui.toast("This page has no such heading.");
        } else {
          const file = links.file(to.file);
          if (!file) return;
          // This page goes away: the preview keeps the keyboard's place.
          root.current?.closest<HTMLElement>(".preview-column")?.focus({ preventScroll: true });
          latest.current?.(file);
        }
      },
    };
    if (!text.trim()) return <p class="pv-empty">This file is empty.</p>;
    return <div class="pv-page">{page.blocks.map((b) => block(b, links))}</div>;
  }, [shown, page, path, canTick]);
  const top = Math.min(...page.outline.map((e) => e.level));
  return <div class="pv" ref={root}>
    {only ? bar : <div class="preview-meta pv-seg"><span class="pv-line">Markdown · {formatBytes(size)}</span>
      <Segmented label="How to show this file" value={shown} onChange={choose} items={[{ value: "page", label: "Page" }, { value: "text", label: "Text" }]} /></div>}
    <div class="text-preview pv-split">
      {!only && page.outline.length > 1 && <nav aria-label="Markdown outline" class="outline pv-outline">{page.outline.map((e) =>
        <button type="button" key={e.id} title={e.text} style={{ paddingInlineStart: `calc(var(--sp-2) + ${Math.min(e.level - top, 4)} * var(--sp-25))` }} onClick={() => go(e.id)}>{e.text}</button>)}</nav>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
      <section class="pv-scroll" aria-label="File text" tabIndex={0}>{body}</section>
    </div>
  </div>;
}
