// Open and make zip files (Labs): what is inside a zip, in the preview side. Folders open in place, a press on a file shows it
// without unpacking the rest, and what is ticked, or all of it, can be taken out beside the zip.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, fileNameProblem, Icon, IconButton, listStep, platformKind } from "@mini/kit";
import { mini } from "@mini/sdk";
import { explain } from "../api";
import { fileIcon, fileTone, formatBytes, relativeTime } from "../core";
import { parentPath } from "../policy";
import { canTake, contentsOf, countFiles, filterRows, isTicked, openAtFirst, partly, rowsOf, sizeWords, toggled, topTicked, totalWords, troubleLine, TROUBLE_LONG, TROUBLE_WORDS, type ZipContents, type ZipNode } from "./contents";
import { JobStopped, rangeOf, workspaceDisk } from "./disk";
import { LookView } from "./LookView";
import { listZip, ZipError, type ReadRange } from "./read";
import { planAll, planSome, tooMuch } from "./takeout";
import type { TakeJob } from "./useZip";
import "./zip.css";

const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** Rows drawn at first; the rest come with "Show more". */
const ROWS = 400;
/** Fewer files than this need no filter. */
const FILTER_FROM = 9;

export function ZipView({ path, size, busy, narrow, onTake }: { path: string; size: number; busy: boolean; narrow: boolean; onTake: (job: TakeJob) => void }) {
  const [state, setState] = useState<{ contents: ZipContents; read: ReadRange } | { problem: string; retry: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [names, setNames] = useState<readonly string[]>([]);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [words, setWords] = useState("");
  const [cursor, setCursor] = useState<string>();
  const [looking, setLooking] = useState<ZipNode>();
  const [most, setMost] = useState(ROWS);
  const list = useRef<HTMLDivElement>(null), back = useRef(false);

  useEffect(() => {
    let live = true;
    setState(undefined);
    const disk = workspaceDisk(mini.context?.workspace), changed = () => new JobStopped("The zip changed while it was open. Open it again.");
    void (async () => {
      const read = rangeOf(disk, path, size, changed), contents = contentsOf(await listZip(size, read), (name) => !!fileNameProblem(name, platformKind()));
      if (!live) return;
      setOpen(openAtFirst(contents)); setTicked(new Set()); setLooking(undefined);
      setState({ contents, read });
    })().catch((e) => { if (live) setState({ problem: explain(e), retry: !(e instanceof ZipError) }); });
    return () => { live = false; };
  }, [path, size, attempt]);
  // The names beside the zip, so the new folder is called what it will be called; read again after a job.
  useEffect(() => {
    if (busy) return;
    let live = true;
    workspaceDisk(mini.context?.workspace).names(parentPath(path)).then((all) => { if (live) setNames(all); }, () => {});
    return () => { live = false; };
  }, [path, busy]);

  const contents = state && "contents" in state ? state.contents : undefined;
  const filtering = !!words.trim();
  const rows = useMemo(() => !contents ? [] : filtering ? filterRows(contents, words) : rowsOf(contents, open), [contents, open, words, filtering]);
  const all = useMemo(() => contents && planAll(contents, path, names), [contents, path, names]);
  const some = useMemo(() => contents && ticked.size ? planSome(contents, ticked, names) : undefined, [contents, ticked, names]);
  const part = useMemo(() => partly(ticked), [ticked]);
  const at = rows.findIndex((row) => row.node.path === cursor);
  // Back from a file: the list has the keyboard again, at that file.
  useEffect(() => { if (!looking && back.current) { back.current = false; list.current?.focus({ preventScroll: true }); reveal(); } }, [looking]);
  const reveal = () => requestAnimationFrame(() => list.current?.querySelector(".at-cursor")?.scrollIntoView?.({ block: "nearest" }));

  const name = leaf(path);
  if (!state) return <EmptyPanel fill kind="loading" title={`Reading ${name}`} />;
  if ("problem" in state) return <EmptyPanel fill icon="box" title="This zip can't be opened" body={state.problem} announce action={state.retry ? { label: "Try again", icon: "refresh", onClick: () => setAttempt((n) => n + 1) } : undefined} />;
  if (!contents?.root.children.length || !all) return <EmptyPanel fill icon="box" title="This zip is empty" body={contents?.clutter ? "It only holds files a computer keeps for itself." : "There is nothing in it to take out."} />;
  const take = (plan: typeof all, whole: boolean) => onTake({ zip: path, size, plan, whole });
  if (looking) return <LookView node={looking} zip={name} read={state.read} busy={busy} onTake={() => take(planSome(contents, new Set([looking.path]), names), false)} onBack={() => { back.current = true; setLooking(undefined); }} />;

  const press = (node: ZipNode) => {
    setCursor(node.path);
    if (!node.dir) { setLooking(node); return; }
    setOpen((had) => { const next = new Set(had); if (!next.delete(node.path)) next.add(node.path); return next; });
  };
  const tick = (node: ZipNode) => { setCursor(node.path); if (canTake(node)) setTicked((had) => toggled(contents, had, node.path)); };
  const key = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const row = rows[at]?.node;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
      const next = Math.min(rows.length - 1, e.key === "ArrowUp" ? Math.max(0, at - 1) : listStep(e.key, at, rows.length) ?? 0);
      if (next >= most) setMost(next + ROWS);
      setCursor(rows[next]?.node.path); reveal();
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && row && !filtering) {
      const opened = open.has(row.path), right = e.key === "ArrowRight";
      if (row.dir && opened !== right) press(row);
      else if (right && row.dir) { const [first] = row.children; if (first) { setCursor(first.path); reveal(); } }
      else if (!right && row.path.includes("/")) { setCursor(parentPath(row.path)); reveal(); }
    } else if (e.key === "Enter" && row) press(row);
    else if (e.key === " ") { if (row && !e.repeat) tick(row); }
    else if (e.key === "Escape" && ticked.size) setTicked(new Set());
    else return;
    e.preventDefault();
  };

  const picked = some ? topTicked(contents, ticked) : [], tooBig = tooMuch(some ?? all), stuck = troubleLine(contents), nothing = !some && !all.files.length && contents.files > 0;
  const beside = parentPath(path) ? `“${leaf(parentPath(path))}”` : "the workspace folder", [only] = picked;
  const head: { what: ComponentChildren; where: string; button: ComponentChildren } = some
    ? { what: `${picked.length === 1 && only ? only.name : `${picked.length.toLocaleString("en-US")} ticked`}, ${sizeWords(some.bytes)}`, where: `Into ${beside}, beside the zip`,
      button: <><IconButton icon="x" label="Let go of ticked items" onClick={() => { setTicked(new Set()); list.current?.focus({ preventScroll: true }); }} /><Button kind="primary" size="sm" disabled={busy || !!tooBig} onClick={() => take(some, false)}>{picked.length === 1 ? "Take out" : `Take out ${picked.length.toLocaleString("en-US")}`}</Button></> }
    : { what: totalWords(contents), where: nothing ? `${formatBytes(size)} as a zip` : `Into a new folder “${all.tops[0]?.name ?? ""}”`,
      button: <Button kind="primary" size="sm" disabled={busy || !!tooBig || nothing} onClick={() => take(all, true)}>Take out all</Button> };
  const drawn = rows.slice(0, most);
  return <div class={`zip${narrow ? " narrow" : ""}`}>
    <div class="zip-head" data-mini-region="preview/zip" data-mini-region-label="Zip file">
      <div class="zip-sum"><strong>{head.what}</strong><span title={head.where}>{head.where}</span></div>
      <div class="zip-acts">{head.button}</div>
    </div>
    {(tooBig || stuck) && <p class="zip-note" role="note"><Icon name="warn" size={13} /><span>{tooBig || stuck}</span></p>}
    {contents.files >= FILTER_FROM && <label class="search-row zip-find"><Icon name="search" size={14} /><input value={words} placeholder="Filter this zip…" aria-label={`Filter the files in ${name}`} onInput={(e) => { setWords(e.currentTarget.value); setMost(ROWS); }}
      onKeyDown={(e) => { if (e.key === "ArrowDown" && !e.isComposing) { e.preventDefault(); setCursor(rows[0]?.node.path); list.current?.focus(); } else if (e.key === "Escape" && words && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setWords(""); } }} /></label>}
    <span class="sr-only" role="status">{filtering ? rows.length ? `${countFiles(rows.length)} found` : "No files found" : ticked.size ? `${picked.length} ticked` : ""}</span>
    <div class="zip-list" ref={list} role="tree" tabIndex={0} aria-label={`Files in ${name}`} aria-multiselectable="true" aria-activedescendant={at >= 0 && at < most ? `zip-row-${at}` : undefined}
      onFocus={() => { if (at < 0) setCursor(rows[0]?.node.path); }} onKeyDown={key}>
      {drawn.map(({ node, depth }, i) => <Row key={node.path} id={`zip-row-${i}`} node={node} depth={depth} at={i === at} sub={filtering ? parentPath(node.path) : ""} open={open.has(node.path)}
        ticked={isTicked(ticked, node.path) ? true : part.has(node.path) ? "mixed" : false} onPress={press} onTick={tick} />)}
      {filtering && !rows.length && <EmptyPanel size="compact" fill icon="search" title="No matches in this zip" body="Try a shorter name." />}
      {!filtering && contents.clutter > 0 && rows.length <= most && <p class="zip-rest">{contents.clutter === 1 ? "1 file that a computer keeps for itself is" : `${contents.clutter.toLocaleString("en-US")} files that a computer keeps for itself are`} not shown and stay{contents.clutter === 1 ? "s" : ""} in the zip.</p>}
    </div>
    {rows.length > most && <div class="zip-more"><Button size="sm" onClick={() => setMost((n) => n + ROWS)}>Show {Math.min(ROWS, rows.length - most).toLocaleString("en-US")} more</Button><span class="muted">{(rows.length - most).toLocaleString("en-US")} not shown</span></div>}
  </div>;
}

function Row({ id, node, depth, at, sub, open, ticked, onPress, onTick }: { id: string; node: ZipNode; depth: number; at: boolean; sub: string; open: boolean; ticked: boolean | "mixed"; onPress: (node: ZipNode) => void; onTick: (node: ZipNode) => void }) {
  const can = canTake(node), when = relativeTime(node.mtime ?? null);
  // biome-ignore lint/a11y/useFocusableInteractive: the tree holds the focus and names this row through aria-activedescendant.
  // biome-ignore lint/a11y/useKeyWithClickEvents: the tree's own key handler does what a press does.
  return <div id={id} role="treeitem" aria-level={depth + 1} aria-expanded={node.dir && !sub ? open : undefined} aria-checked={can ? ticked : undefined} aria-selected={at}
    class={`file-row zip-row${at ? " at-cursor" : ""}${ticked === true ? " ticked" : ""}${node.trouble ? " stuck" : ""}${sub ? " with-sub" : ""}`} style={{ "--depth": Math.min(depth, 12) }}
    title={node.trouble ? TROUBLE_LONG[node.trouble] : undefined} onClick={(e) => { if (e.target instanceof Element && e.target.closest("[data-tick]")) onTick(node); else onPress(node); }}>
    <span class="zip-tick" data-tick={can ? "" : undefined} data-on={can && ticked ? String(ticked) : undefined} aria-hidden="true">{can && <i>{ticked && <Icon name={ticked === "mixed" ? "minus" : "check"} size={11} />}</i>}</span>
    <span class="zip-arrow" data-open={open ? "" : undefined} aria-hidden="true">{node.dir && <Icon name="right" size={12} />}</span>
    <span class={`ficon tone-${node.trouble ? "blocked" : fileTone({ kind: node.dir ? "dir" : "file", name: node.name })}`} aria-hidden="true"><Icon name={node.trouble ? node.trouble === "password" ? "lock" : "warn" : fileIcon({ kind: node.dir ? "dir" : "file", name: node.name })} size={14} /></span>
    {sub ? <span class="file-text"><span class="file-name">{node.name}</span><span class="file-sub">{sub}</span></span> : <span class="file-name">{node.name}</span>}
    {node.trouble ? <span class="row-meta zip-why">{TROUBLE_WORDS[node.trouble]}</span> : <>
      {node.dir ? <span class="row-meta zip-when">{countFiles(node.files)}</span> : <span class="row-meta zip-when" title={when && node.mtime ? `Changed ${new Date(node.mtime).toLocaleString()}` : undefined}>{when}</span>}
      <span class="row-meta mono zip-size">{sizeWords(node.size)}</span></>}
  </div>;
}
