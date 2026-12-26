// Quick look (Labs): the large view of one thing, by what it is. Every kind is drawn by the view Files has for it already.
import type { ComponentChildren, JSX, Ref } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { EmptyPanel, Icon } from "@mini/kit";
import { api, explain } from "../api";
import { copyText } from "../copyText";
import { fileIcon, fileTone, formatBytes, sortEntries, type FileEntry, type Preview } from "../core";
import { numberColumns } from "../csvLook";
import { sentPath } from "../handoff/sends";
import { kindOf } from "../kinds/kind";
import { openBytes } from "../kinds/read";
import { lazyPanel } from "../lazyPanel";
import { NumberedCode } from "../NumberedCode";
import { jsonNode } from "../previews/jsonTree";
import { PageView } from "../previews/PageView";
import { itemCount } from "../previewWords";
import { openZip, type OpenZip } from "../zip/disk";
import { rowsOf, treeOf } from "../zip/rows";
import { Mark } from "./Details";
import { firstFacts } from "./facts";
import { kindWords, nameOf, sortOf, type LookItem } from "./item";
import { PdfPages } from "./PdfPages";
import { plural } from "./words";
import { ZoomPicture, type Zoomer } from "./ZoomPicture";
import "../previews/previews.css";

const KindView = lazyPanel(() => import("../kinds/KindView").then((m) => m.KindView));
const quiet = () => {};

/** Nothing to draw: what it is, why it is not shown, and its facts, so the look was not for nothing. */
export function Cannot({ item, why, title }: { item: LookItem; why: string; title?: string }): JSX.Element {
  const elsewhere = () => void mini.intents.send({ intent: "open.file", data: { path: sentPath(item.path) } }).catch(() => mini.ui.toastError("Files could not hand the file over. Try again."));
  return <section class="look-cannot" aria-label={nameOf(item.path)}>
    <Mark item={item} size={96} draw={false} />
    <h3>{title ?? nameOf(item.path)}</h3><p role="status">{why}</p>
    <dl>{firstFacts(item).facts.map((fact) => <div key={fact.key}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}</dl>
    {item.kind === "file" && !item.blocked && item.size > 0 && <button type="button" class="btn" onClick={elsewhere}><Icon name="popout" size={14} />Open with another app</button>}
  </section>;
}

const FIGURE = /^[\d\s.,:/%$€£¥₹+()-]{1,24}$/;
function Cells({ rows, note }: { rows: string[][]; note?: string }) {
  const figures = useMemo(() => numberColumns(rows), [rows]);
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="csv-wrap look-cells" data-scroll aria-label="Table" tabIndex={0}><table>{note && <caption>{note}</caption>}<tbody>{rows.map((row, ri) => <tr key={ri}>{row.map((cell, ci) => ri === 0 ? <th key={ci} scope="col" class={figures.has(ci) ? "num" : undefined}>{cell}</th>
    : <td key={ci} class={figures.has(ci) ? "fig num" : FIGURE.test(cell) ? "fig" : undefined}>{cell}</td>)}</tr>)}</tbody></table></section>;
}
// biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
const Text = ({ text, note }: { text: string; note?: ComponentChildren }) => <>{note && <p class="look-line">{note}</p>}<section class="text-preview" data-scroll aria-label="File text" tabIndex={0}><div class="numbered-code"><NumberedCode text={text} /></div></section></>;

/** So much of a text that is too large for the preview is shown. */
const START = 256 * 1024;
type Read = { kind: "reading" } | { kind: "failed"; why: string } | { kind: "ready"; preview: Preview; start?: string };

function Written({ item, open }: { item: LookItem; open: (path: string) => void }): JSX.Element {
  const [read, setRead] = useState<Read>({ kind: "reading" });
  useEffect(() => {
    let live = true;
    (async () => {
      const got = await api.read(item.path, { trackRecent: false });
      if (!got?.preview) throw new Error("Files could not read this file.");
      let start: string | undefined;
      if (got.preview.kind === "oversize" && !kindOf(item.path)) {
        const bytes = await openBytes(item.path, mini.context?.workspace).range(0, START);
        // Cut in the middle of a letter, the last one is left out; anything that is not text says so here.
        if (!bytes.includes(0)) try { start = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: true }).replace(/\n[^\n]*$/, ""); } catch { /* not text */ }
      }
      if (live) setRead({ kind: "ready", preview: got.preview, ...(start ? { start } : {}) });
    })().catch((e) => { if (live) setRead({ kind: "failed", why: explain(e) }); });
    return () => { live = false; };
  }, []);
  const tree = useMemo(() => read.kind === "ready" && read.preview.kind === "json" && read.preview.tree !== undefined ? jsonNode(read.preview.tree, "root", 0, { nodes: 0, truncated: false }) : null, [read]);
  if (read.kind === "reading") return <EmptyPanel fill kind="loading" title={`Reading ${nameOf(item.path)}`} />;
  if (read.kind === "failed") return <Cannot item={item} why={read.why} />;
  const { preview, start } = read, kind = kindOf(item.path);
  if ((preview.kind === "binary" || preview.kind === "oversize") && kind) return <KindView path={item.path} size={preview.size} kind={kind} inSight copy={copyText} onWords={quiet} onParts={quiet} />;
  if (start) return <Text text={start} note={`This file is large (${formatBytes(preview.size)}), so only its first part is shown.`} />;
  if (preview.kind === "binary" || preview.kind === "oversize") return <Cannot item={item} why="Files can't show this kind of file." />;
  if (!preview.size) return <Cannot item={item} why="This file is empty." />;
  if (preview.kind === "markdown") return <PageView path={item.path} text={preview.content ?? ""} size={preview.size} openFile={open} />;
  if (preview.kind === "csv") return <Cells rows={preview.rows ?? []} note={preview.summary} />;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  if (tree) return <section class="json-tree" data-scroll aria-label="JSON" tabIndex={0}>{tree}</section>;
  return <Text text={preview.content ?? ""} />;
}

const MOST_ROWS = 1500, OPEN_UP_TO = 60;
function Packed({ item }: { item: LookItem }): JSX.Element {
  const [zip, setZip] = useState<OpenZip>(), [why, setWhy] = useState(""), [folders, setFolders] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let live = true;
    openZip(item.path).then((next) => { if (live) { setFolders(new Set(next.layout.items.length <= OPEN_UP_TO ? next.layout.folders : [])); setZip(next); } }, (e) => { if (live) setWhy(explain(e)); });
    return () => { live = false; };
  }, []);
  const tree = useMemo(() => zip && treeOf(zip.layout), [zip]), rows = useMemo(() => zip && tree ? rowsOf(tree, folders, "", zip.layout) : [], [zip, tree, folders]);
  if (why) return <Cannot item={item} why={why} />;
  if (!zip) return <EmptyPanel fill kind="loading" title="Looking inside" />;
  if (!rows.length) return <Cannot item={item} why="This zip is empty." />;
  const toggle = (path: string) => setFolders((all) => { const next = new Set(all); if (!next.delete(path)) next.add(path); return next; });
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="look-pack" data-scroll aria-label={`What is in ${nameOf(item.path)}`} tabIndex={0}>
    <p class="look-line">{plural(zip.layout.items.length, "file")} in it. Nothing is unpacked by looking.</p>
    <ul>{rows.slice(0, MOST_ROWS).map((row) => {
      const file = { kind: row.folder ? "dir" : "file", name: row.name }, inside = <><span class={`ficon tone-${fileTone(file)}`} aria-hidden="true"><Icon name={fileIcon(file)} size={14} /></span><span class="look-name">{row.name}</span><span class="look-size">{row.folder ? plural(row.under.length, "file") : formatBytes(row.size)}</span></>;
      return <li key={row.path} style={{ "--depth": Math.min(row.depth, 10) }}>{row.folder ? <button type="button" aria-expanded={!!row.open} onClick={() => toggle(row.path)}><Icon name="right" size={12} />{inside}</button> : <div>{inside}</div>}</li>;
    })}</ul>
    {rows.length > MOST_ROWS && <p class="look-line">And {plural(rows.length - MOST_ROWS, "more", "more")}.</p>}
  </section>;
}

const MOST_TILES = 60;
function Inside({ item, look }: { item: LookItem; look: (item: LookItem) => void }): JSX.Element {
  const [rows, setRows] = useState<FileEntry[]>(), [why, setWhy] = useState("");
  useEffect(() => {
    let live = true;
    api.list(item.path).then((got) => { if (live) setRows(sortEntries(got.entries.filter((e) => !e.hidden && !e.blocked), "name")); }, (e) => { if (live) setWhy(explain(e)); });
    return () => { live = false; };
  }, []);
  if (why) return <Cannot item={item} why={why} />;
  if (!rows) return <EmptyPanel fill kind="loading" title={`Reading ${nameOf(item.path)}`} />;
  if (!rows.length) return <EmptyPanel fill icon="folder" title="This folder is empty" />;
  // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it.
  return <section class="look-inside" data-scroll aria-label={`What is in ${nameOf(item.path)}`} tabIndex={0}>
    <ul>{rows.slice(0, MOST_TILES).map((row) => <li key={row.path}><button type="button" title={row.name} onClick={() => look(row)}><Mark item={row} size={72} /><span>{row.name}</span></button></li>)}</ul>
    {rows.length > MOST_TILES && <p class="look-line">And {itemCount(rows.length - MOST_TILES)} more.</p>}
  </section>;
}

export function Stage({ item, zoomer, open, look }: { item: LookItem; zoomer: Ref<Zoomer>; /** Open a file in Files, as a link on a page does. */ open: (path: string) => void; /** Show another thing here. */ look: (item: LookItem) => void }): JSX.Element {
  if (item.blocked) return <Cannot item={item} why={item.blockReason ?? "Files keeps this one closed."} />;
  const sort = sortOf(item);
  if (sort === "folder") return <Inside item={item} look={look} />;
  if (item.kind !== "file") return <Cannot item={item} why={`Files does not follow links, so it does not show what this ${kindWords(item).toLowerCase()} leads to.`} />;
  if (!item.size) return <Cannot item={item} why="This file is empty." />;
  if (sort === "picture") return <ZoomPicture item={item} hand={zoomer} />;
  if (sort === "pdf") return <PdfPages item={item} />;
  if (sort === "zip") return <Packed item={item} />;
  return <Written item={item} open={open} />;
}
