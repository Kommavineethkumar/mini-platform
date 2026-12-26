// History (Labs): the page. What was done, by day, the newest first: each in one sentence, with who did it and when. A press goes to the
// file; a job on many opens. "Take back" asks the worker, which looks first whether it is still safe, and says here why when it is not.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, EmptyPanel, Field, Icon, IconButton, Select, Spinner, type IconName } from "@mini/kit";
import { fileIcon, fileTone } from "../core";
import { copyText } from "../copyText";
import { midnight } from "../finder/dates";
import { useRowMenu } from "../handoff/useRowMenu";
import { MoreMenu, type MoreRow } from "../MoreMenu";
import { clockTime, dayWords } from "../newhere/model";
import { clockNow } from "../newhere/useNewHere";
import { fits, historyOf, isBackAll, KEEP_DAYS, KINDS, leaf, mayTry, plural, said, sizeOf, whereNow, whereWords, whoWords, type Item, type Kind, type Row } from "./model";
import type { TakenBack } from "./takeBack";
import "./history.css";

export interface HistoryHost {
  /** Once they were read. */
  rows?: readonly Row[];
  failed: boolean;
  /** Only this file's, or this folder's. */
  of?: string; ofDir: boolean;
  narrow: boolean; covered: boolean; selection: string | null;
  only: (of?: string, dir?: boolean) => void;
  again: () => void;
  back: (row: Row, items?: number[]) => Promise<TakenBack | string>;
  forget: (ids: readonly string[]) => Promise<void>;
  open: (path: string, kind: "file" | "dir") => void;
  show: (path: string) => void;
  openTrash: () => void;
  close: () => void;
}
const ROWS_AT_ONCE = 100, ANY = "";
const ICON: Record<Kind, IconName> = { made: "plus", changed: "edit", renamed: "text", moved: "folder", copied: "copy", tidied: "wand", trashed: "trash", back: "undo", emptied: "trash" };

export function HistoryPage({ host }: { host: HistoryHost }) {
  const box = useRef<HTMLElement>(null), [query, setQuery] = useState(""), [kind, setKind] = useState<Kind | "">(ANY), [by, setBy] = useState("*"), [many, setMany] = useState(ROWS_AT_ONCE);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set()), [why, setWhy] = useState<ReadonlyMap<string, string>>(new Map()), [busy, setBusy] = useState<string>(), [clearing, setClearing] = useState(false), [cursor, setCursor] = useState<string>(), [told, setTold] = useState("");
  const all = host.rows, clock = clockNow(), words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const mine = useMemo(() => !all ? [] : host.of === undefined ? all : historyOf(all, host.of), [all, host.of]);
  const kinds = KINDS.filter((k) => k.id === kind || mine.some((r) => r.kind === k.id)), people = [...new Set([...(by === "*" ? [] : [by]), ...mine.map((r) => r.by)])].sort((a, b) => whoWords(a).localeCompare(whoWords(b)));
  const found = useMemo(() => mine.filter((r) => (!kind || r.kind === kind) && (by === "*" || r.by === by) && fits(r, words)), [mine, kind, by, words.join(" ")]);
  const shown = found.slice(0, many), narrowed = !!words.length || !!kind || by !== "*", at = cursor && shown.some((r) => r.id === cursor) ? cursor : shown[0]?.id;
  const days = useMemo(() => { const out: { day: number; rows: Row[] }[] = []; for (const r of shown) { const day = midnight(r.at), last = out.at(-1); if (last?.day === day) last.rows.push(r); else out.push({ day, rows: [r] }); } return out; }, [shown]);
  const clearFilters = () => { setQuery(""); setKind(ANY); setBy("*"); };

  const ready = !!all;
  useEffect(() => { if (ready) (box.current?.querySelector<HTMLElement>(".hist-open") ?? box.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, [ready, host.of]);
  // A page that opens a file on a narrow window is covered by it: coming back, the keys are where they were.
  const wasCovered = useRef(host.covered);
  useEffect(() => { if (wasCovered.current && !host.covered) box.current?.querySelector<HTMLElement>('.hist-open[tabindex="0"]')?.focus({ preventScroll: true }); wasCovered.current = host.covered; }, [host.covered]);

  const whereIs = (row: Row, item: Item) => all ? whereNow(all, row, item) : "trash";
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const back = async (row: Row, items?: number[]) => {
    const key = items?.length === 1 ? `${row.id}:${items[0]}` : row.id;
    if (busy) return;
    setBusy(key); setWhy((w) => { const next = new Map(w); next.delete(key); return next; });
    const out = await host.back(row, items);
    if (!live.current) { if (typeof out !== "string" && out.back) mini.ui.toast(out.text); return; }
    setBusy(undefined);
    const notes = new Map<string, string>();
    if (typeof out === "string") notes.set(key, out);
    else {
      if (out.leftCount && row.undo) notes.set(row.id, out.text);
      else for (const one of out.left) { const n = row.items.findIndex((i, at) => (i.to ?? i.from) === one.path && (!items || items.includes(at))); notes.set(row.items.length === 1 || n < 0 ? row.id : `${row.id}:${n}`, one.why); }
      // What stayed is in the list of a job on many: it opens, so that the reasons are seen.
      if (out.left.length && row.items.length > 1 && !row.undo) { setOpened((o) => new Set(o).add(row.id)); if (!items) notes.set(row.id, out.back ? `${plural(out.back, "item")} went back, ${plural(out.leftCount, "item")} stayed. Why is said beside each.` : "None of these could go back. Why is said beside each."); }
      if (out.back) mini.ui.toast(out.text);
    }
    setWhy((w) => new Map([...w, ...notes])); setTold([...notes.values()][0] ?? (typeof out === "string" ? out : out.text));
    setTimeout(() => { if (live.current && document.activeElement === document.body) box.current?.querySelector<HTMLElement>('.hist-open[tabindex="0"]')?.focus({ preventScroll: true }); }, 60);
  };
  const go = (row: Row, item: Item) => { const to = whereIs(row, item); if (to === "trash") host.openTrash(); else host.open(to, item.kind); };
  const toggle = (id: string) => setOpened((o) => { const next = new Set(o); if (!next.delete(id)) next.add(id); return next; });
  const press = (row: Row) => { setCursor(row.id); const [one] = row.items; if (row.kind === "emptied") return; if (one && row.items.length === 1 && !row.undo) go(row, one); else toggle(row.id); };

  const menu = useRowMenu<Row & { path: string }>({
    workspace: "", shown: useMemo(() => shown.map((r) => ({ ...r, path: r.id })), [shown]), point: setCursor,
    rows: ({ path: _path, ...r }) => {
      const [one] = r.items, single = one && r.items.length === 1 ? one : undefined, to = single && whereIs(r, single);
      const first: MoreRow[] = single && to ? to === "trash" ? [{ key: "trash", label: "Open Trash", icon: "trash", onSelect: host.openTrash }]
        : [{ key: "open", label: single.kind === "dir" ? "Open folder" : "Open", icon: single.kind === "dir" ? "folder" : "doc", onSelect: () => go(r, single) }, { key: "show", label: "Show in its folder", icon: "folder", onSelect: () => host.show(to) }, ...(to === host.of ? [] : [{ key: "only", label: "Only its history", icon: "history", onSelect: () => host.only(to, single.kind === "dir") } satisfies MoreRow]), { key: "path", label: "Copy path", icon: "copy", onSelect: () => void copyText(to) }]
        : r.items.length ? [{ key: "list", label: opened.has(r.id) ? "Close the list" : `Show all ${r.items.length.toLocaleString("en-US")}`, icon: "list", onSelect: () => toggle(r.id) }] : [];
      return [first, mayTry(r) ? [{ key: "back", label: "Take back", icon: "undo", disabled: !!busy, onSelect: () => void back(r) }] : [], [{ key: "forget", label: "Remove from history", icon: "x", onSelect: () => void host.forget([r.id]) }]].filter((g): g is MoreRow[] => g.length > 0);
    },
  });
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    const line = e.target instanceof Element ? e.target.closest<HTMLElement>(".hist-row") : null, id = line?.dataset.flipKey;
    if (menu.onKey(e, id)) return;
    if (e.key === "Escape") { e.preventDefault(); if (narrowed) clearFilters(); else if (host.of !== undefined) host.only(); else host.close(); return; }
    const row = shown.find((r) => r.id === id);
    if (row && (e.key === "ArrowRight" || e.key === "ArrowLeft") && row.items.length > 1 && opened.has(row.id) !== (e.key === "ArrowRight")) { e.preventDefault(); toggle(row.id); return; }
    if (!/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key) || (e.target instanceof HTMLInputElement && e.key !== "ArrowDown")) return;
    const lines = [...(box.current?.querySelectorAll<HTMLElement>(".hist-open, .hist-item-open") ?? [])], now = lines.indexOf(document.activeElement as HTMLElement);
    const to = lines[e.key === "Home" ? 0 : e.key === "End" ? lines.length - 1 : e.key === "ArrowDown" ? Math.min(lines.length - 1, now + 1) : Math.max(0, now - 1)];
    if (to) { e.preventDefault(); to.focus(); to.scrollIntoView?.({ block: "nearest" }); }
  };

  const wasDone = (b: { at: number; by: string }) => <span class="hist-was"><Icon name="undo" size={11} />Taken back{b.by ? ` by ${whoWords(b.by)}` : ""}, {midnight(b.at) === midnight(clock.now) ? clockTime(b.at, clock) : dayWords(midnight(b.at), clock)}</span>;
  const line = (r: Row) => {
    const gone = isBackAll(r), group = r.items.length > 1 || (!!r.undo && r.items.length > 0), isOpen = group && opened.has(r.id), note = why.get(r.id), place = whereWords(r), did = r.back ?? r.items.find((i) => i.back)?.back, some = r.items.filter((i) => i.back).length;
    const current = r.items.length === 1 && r.items[0] !== undefined && !!host.selection && whereIs(r, r.items[0]) === host.selection;
    return <li key={r.id} class={`hist-row${gone ? " was" : ""}${current ? " open" : ""}`} data-flip-key={r.id} data-kind={r.kind}>
      <div class="hist-line"><button type="button" class="hist-open" tabIndex={r.id === at ? 0 : -1} aria-expanded={group ? isOpen : undefined} aria-current={current ? "true" : undefined} onFocus={() => setCursor(r.id)} onClick={() => press(r)}>
        <span class="hist-mark" aria-hidden="true"><Icon name={ICON[r.kind]} size={14} /></span>
        <span class="hist-what"><span class="hist-said"><bdi>{said(r)}</bdi>{group && <Icon name={isOpen ? "down" : "right"} size={12} />}</span>
          <span class="hist-sub"><time dateTime={new Date(r.at).toISOString()}>{clockTime(r.at, clock)}</time><span class="hist-who" data-by={r.by ? "other" : undefined}>{r.by && <Icon name={r.by === "agent" || r.by.startsWith("x:") ? "agent" : r.by === "rule" ? "wand" : "grid"} size={11} />}{whoWords(r.by)}</span>{place && <span class="hist-place"><bdi>{place}</bdi></span>}</span>
          {gone && did ? wasDone(did) : some > 0 ? <span class="hist-was">{plural(some, "item")} taken back</span> : null}</span></button>
        <span class="hist-acts">{busy === r.id ? <Spinner size={13} label="Taking back" /> : mayTry(r) && <Button size="sm" kind="ghost" disabled={!!busy} label={`Take back: ${said(r)}`} onClick={() => void back(r)}>Take back</Button>}
          <IconButton icon="more" size={14} label={`More for ${said(r)}`} haspopup="menu" onClick={menu.onMenu} /></span></div>
      {note && <p class="hist-why"><Icon name="info" size={12} /><span>{note}</span></p>}
      {isOpen && <ul class="hist-items">{r.items.map((i, n) => { const path = i.to ?? i.from ?? "", entry = { kind: i.kind, name: leaf(path) }, key = `${r.id}:${n}`, not = why.get(key);
        return <li key={key}><div><button type="button" class="hist-item-open" tabIndex={-1} title={path} onClick={() => go(r, i)}><span class="hist-file" data-tone={fileTone(entry)} aria-hidden="true"><Icon name={fileIcon(entry)} size={13} /></span><span><bdi>{r.kind === "renamed" && i.from ? `${leaf(i.from)} to ${leaf(path)}` : leaf(path)}</bdi>{not ? <small class="hist-not">{not}</small> : i.back ? <small>Taken back</small> : r.kind === "tidied" && i.to ? <small><bdi>{i.to.split("/").slice(0, -1).join("/")}</bdi></small> : null}</span></button>
          {busy === key ? <Spinner size={12} label="Taking back" /> : !r.undo && !r.back && !i.back && i.undo && <Button size="sm" kind="ghost" disabled={!!busy} label={`Take back ${leaf(path)}`} onClick={() => void back(r, [n])}>Take back</Button>}</div></li>; })}
        {sizeOf(r) > r.items.length && <li class="hist-rest">and {plural(sizeOf(r) - r.items.length, "more", "more")}</li>}</ul>}
    </li>;
  };
  const name = host.of === undefined ? "" : leaf(host.of), nothing = ready && !mine.length;
  return <><section ref={box} class={`hist-page${host.covered ? " hidden-narrow" : ""}`} aria-label={name ? `History of ${name}` : "History"} data-mini-region="history" data-mini-region-label="History" onKeyDown={onKey}>
    <header class="hist-top"><span class="hist-badge" aria-hidden="true"><Icon name="history" size={16} /></span><div class="hist-title"><h2>History</h2><p>{name ? <>of <bdi title={host.of}>{name}</bdi></> : all ? narrowed ? `${found.length.toLocaleString("en-US")} of ${plural(mine.length, "change")}` : plural(mine.length, "change") : ""}</p></div>
      {host.of !== undefined && <Button size="sm" onClick={() => host.only()}>Show all</Button>}
      {!!all?.length && <MoreMenu label="More for the history" menuLabel="History" groups={[[{ key: "clear", label: "Clear history…", sub: "Your files stay as they are", icon: "trash", onSelect: () => setClearing(true) }]]} />}
      <IconButton icon="x" label="Close the history" onClick={host.close} /></header>
    {mine.length > 0 && <div class="hist-tools"><Field icon="search" ariaLabel="Find in the history" placeholder="Find a name, a folder or a change" value={query} onInput={(v) => { setQuery(v); setMany(ROWS_AT_ONCE); }} />
      <Select<Kind | ""> ariaLabel="Kind of change" value={kind} onChange={(v) => { setKind(v); setMany(ROWS_AT_ONCE); }} options={[{ value: "", label: "All changes" }, ...kinds.map((k) => ({ value: k.id, label: k.label }))]} />
      {people.length > 1 && <Select<string> ariaLabel="Who did it" value={by} onChange={(v) => { setBy(v); setMany(ROWS_AT_ONCE); }} options={[{ value: "*", label: "Anyone" }, ...people.map((p) => ({ value: p, label: whoWords(p) }))]} />}</div>}
    {/* biome-ignore lint/a11y/noStaticElementInteractions: a right-click on a row opens the menu its button and the menu key open too. */}
    <div class="hist-body mini-scroll-fade" onContextMenu={menu.onMenu}>
      {host.failed ? <EmptyPanel kind="error" title="Files could not read the history" body="It is still kept. Try again in a moment." action={{ label: "Try again", icon: "refresh", onClick: host.again }} />
        : !ready ? <div class="loading"><Spinner /> Reading the history</div>
        : nothing ? <EmptyPanel size="compact" art={<span class="hist-art"><i data-kind="moved"><Icon name="folder" size={18} /></i><i data-kind="made"><Icon name="history" size={24} /></i><i data-kind="copied"><Icon name="undo" size={18} /></i></span>} title={name ? "Nothing noted for this one yet" : "Nothing noted yet"}
          body={name ? "What is done to it in Files from now on shows here. What was done before, or by other programs, is not known." : "What you, the Agent or another app moves, renames, copies, makes or puts in Trash through Files shows here, and you can take it back."} action={name && all?.length ? { label: "Show all history", onClick: () => host.only() } : undefined} />
        : !found.length ? <EmptyPanel size="compact" icon="search" title="Nothing here fits" body="Names, folders and kinds of change were looked at." action={{ label: "Clear search and filters", onClick: clearFilters }} announce />
        : days.map(({ day, rows }) => <section key={day} class="hist-day" aria-label={dayWords(day, clock)}><h3>{dayWords(day, clock)}<span>{rows.length < 2 ? "" : rows.length.toLocaleString("en-US")}</span></h3><ul>{rows.map(line)}</ul></section>)}
      {found.length > shown.length && <p class="hist-more"><Button size="sm" onClick={() => setMany((n) => n + ROWS_AT_ONCE)}>Show {Math.min(ROWS_AT_ONCE, found.length - shown.length)} more</Button></p>}
      {ready && !nothing && !host.failed && found.length <= shown.length && !!found.length && <p class="hist-quiet">Kept on this device for {KEEP_DAYS} days. Changes made by other programs are not in it.</p>}
    </div>
    <span class="sr-only" role="status">{told}</span>
    {menu.layer}
  </section>
    {clearing && <Dialog title="Clear the history?" width={400} onClose={() => setClearing(false)} footer={<><Button onClick={() => setClearing(false)}>Cancel</Button><Button kind="danger" onClick={() => { setClearing(false); void host.forget((all ?? []).map((r) => r.id)); }}>Clear history</Button></>}>
      <p class="hist-clear">{plural(all?.length ?? 0, "entry", "entries")} will go, and none of them can be taken back from here any more. Your files stay as they are.</p></Dialog>}</>;
}
