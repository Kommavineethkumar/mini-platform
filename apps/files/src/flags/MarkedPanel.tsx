// Files to come back to (Labs): the page of everything that is marked in this workspace, wherever it is kept. It stands where the file list
// stands, so a file opens beside it. Files that are no longer where they were are found again from here.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, EmptyPanel, IconButton, LinkButton, Popover, Segmented, Spinner } from "@mini/kit";
import { api } from "../api";
import type { Change, Said } from "./store";
import { dueWords, fullDay, type Clock } from "./day";
import { NamesForm } from "./MarkForm";
import { MarkShape } from "./MarkShape";
import { groupMarks, inTrash, leaf, MARKS, nameOf, placeOf, plural, short, type Mark, type MarkId, type Names } from "./model";
import { lookAt, seek, type Lead, type Seen, type Trail } from "./seek";

/** What stays as it was while Files is open. */
export interface PageHeld { by: "day" | "mark"; only?: MarkId }
export interface PageHost {
  held: PageHeld;
  marks: ReadonlyMap<string, Mark>;
  names: Names;
  clock: Clock;
  narrow: boolean;
  covered: boolean;
  selection: string | null;
  /** The open folder's own list, a new one each time it was read. */
  listed: unknown;
  /** Throws once another workspace is open. */
  here: () => void;
  open: (mark: Mark) => void;
  show: (mark: Mark) => void;
  change: (changes: Change[]) => Promise<Said[]>;
  edit: (mark: Mark, at: HTMLElement) => void;
  setNames: (names: Names) => void;
  openTrash: () => void;
  close: () => void;
}
interface Last { words: string; changes: Change[] }
const ROWS = 200, STALE_MS = 4000;

export function MarkedPanel({ host }: { host: PageHost }) {
  const { held, marks, names, clock, narrow } = host;
  const [by, setBy] = useState(held.by), [only, setOnly] = useState(held.only), [more, setMore] = useState(ROWS), [naming, setNaming] = useState<{ x: number; y: number }>();
  Object.assign(held, { by, only });
  const [seen, setSeen] = useState<ReadonlyMap<string, Seen>>(new Map()), [trails, setTrails] = useState<ReadonlyMap<string, Trail>>(new Map()), [seeking, setSeeking] = useState<readonly string[]>([]);
  const [last, setLast] = useState<Last>(), [said, setSaid] = useState("");
  const box = useRef<HTMLElement>(null), now = useRef(host), live = useRef(true);
  now.current = host;
  useEffect(() => () => { live.current = false; }, []);

  const all = useMemo(() => [...marks.values()].filter((m) => !inTrash(m.path)), [marks]), trashed = marks.size - all.length;
  const used = useMemo(() => MARKS.flatMap((m) => { const n = all.filter((x) => x.mark === m.id).length; return n ? [{ ...m, n }] : []; }), [all]);
  // The last one with this mark was done: every mark shows again.
  const filter = only && used.some((m) => m.id === only) ? only : undefined;
  const groups = useMemo(() => groupMarks(filter ? all.filter((m) => m.mark === filter) : all, by, names, clock.now), [all, filter, by, names, clock]);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  // ---- are they still there
  const [turn, setTurn] = useState(0), lookedAt = useRef(0), paths = useMemo(() => all.map((m) => m.path).sort().join("\n"), [all]);
  const known = useRef(new Map<string, Seen>());
  const list = async (folder: string) => { now.current.here(); return api.list(folder, true); };
  useEffect(() => {
    let stopped = false;
    const fresh = Date.now() - lookedAt.current > STALE_MS || turn > 0;
    // After one is marked or done only what is new is looked at; the rest was seen a moment ago.
    const todo = [...now.current.marks.values()].filter((m) => !inTrash(m.path) && (fresh || !known.current.has(m.path)));
    if (fresh) lookedAt.current = Date.now();
    void lookAt(todo, { list, stopped: () => stopped, found: (part) => {
      for (const [path, one] of part) known.current.set(path, one);
      setSeen(new Map(known.current));
      // Quietly kept right: how big a file is now, and a name that only changed its capital letters.
      const changes = [...part].flatMap(([path, one]): Change[] => {
        const was = now.current.marks.get(path);
        if (!was || !("size" in one) && one.at !== "renamed") return [];
        const next = { ...was, ...(one.size === undefined ? {} : { size: one.size }) };
        if (one.at === "renamed") return now.current.marks.has(one.path) ? [] : [{ path: one.path, was: undefined, next: { ...next, path: one.path } }, { path, was, next: undefined }];
        return one.size !== undefined && one.size !== was.size ? [{ path, was, next }] : [];
      });
      if (changes.length) void now.current.change(changes);
    } });
    return () => { stopped = true; };
  }, [paths, turn]);
  const first = useRef(host.listed);
  useEffect(() => { if (first.current !== host.listed) { first.current = host.listed; if (Date.now() - lookedAt.current > 500) setTurn((n) => n + 1); } }, [host.listed]);
  useEffect(() => {
    const back = () => { if (document.visibilityState !== "hidden" && Date.now() - lookedAt.current > STALE_MS) setTurn((n) => n + 1); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);
  const gone = all.filter((m) => seen.get(m.path)?.at === "gone");

  // ---- the keyboard
  const buttons = () => [...(box.current?.querySelectorAll<HTMLElement>(".flag-open, .flag-lost button") ?? [])];
  const focusNear = (at: number) => { setTimeout(() => { const rows = buttons(); (rows[Math.min(at, rows.length - 1)] ?? box.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: false }); }, 0); };
  useEffect(() => { (buttons()[0] ?? box.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true }); }, []);
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape") { e.preventDefault(); host.close(); return; }
    if (!/^(ArrowDown|ArrowUp|Home|End)$/.test(e.key) || !(e.target instanceof Element) || !e.target.closest(".flag-rows")) return;
    const rows = [...(box.current?.querySelectorAll<HTMLElement>(".flag-item") ?? [])], at = rows.findIndex((r) => r.contains(e.target as Node));
    const to = rows[e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (to) { e.preventDefault(); to.querySelector<HTMLElement>("button")?.focus(); to.scrollIntoView?.({ block: "nearest" }); }
  };

  // ---- what a press does
  const took = (path: string) => { known.current.delete(path); setTrails((t) => { const next = new Map(t); next.delete(path); return next; }); };
  const remove = async (m: Mark, words: string) => {
    const at = buttons().findIndex((b) => b.closest(".flag-item")?.getAttribute("data-path") === m.path), change = { path: m.path, was: m, next: undefined };
    if ((await host.change([change]))[0] !== "done" || !live.current) return;
    took(m.path); setLast({ words, changes: [change] }); setSaid(words); focusNear(Math.max(0, at));
  };
  const undo = async () => {
    if (!last) return;
    const back = last.changes.map((c) => ({ path: c.path, was: c.next, next: c.was })).reverse(), out = await host.change(back);
    if (!live.current) return;
    setLast(undefined); setSaid(out.every((s) => s === "done") ? "Put back." : "Some marks changed since, so not all were put back.");
    const path = back.find((c) => c.next)?.path;
    setTimeout(() => { [...(box.current?.querySelectorAll<HTMLElement>(".flag-item") ?? [])].find((r) => r.dataset.path === path)?.querySelector<HTMLElement>("button")?.focus(); }, 60);
  };
  const follow = (m: Mark, lead: Lead): Change[] => [{ path: lead.path, was: undefined, next: { ...m, path: lead.path, ...(lead.size === undefined ? {} : { size: lead.size }) } }, { path: m.path, was: m, next: undefined }];
  const find = async (lost: Mark[]) => {
    setSeeking(lost.map((m) => m.path)); setSaid("Looking for them.");
    try {
      const { trails: found, all: whole } = await seek(lost, new Set(marks.keys()), { list, stopped: () => !live.current });
      if (!live.current) return;
      // One place that has the same name and size is the file; two marks never go to one place.
      const taken = new Set<string>(), sure = lost.filter((m) => { const t = found.get(m.path), to = t?.leads[0]?.path; if (!t?.sure || !to || taken.has(to)) return false; taken.add(to); return true; });
      const plans = sure.map((m) => ({ m, changes: (found.get(m.path)?.leads ?? []).slice(0, 1).flatMap((lead) => follow(m, lead)) }));
      const out = plans.length ? await host.change(plans.flatMap((p) => p.changes)) : [], moved = plans.filter((_, i) => out[i * 2] === "done");
      if (!live.current) return;
      for (const { m } of moved) { known.current.delete(m.path); found.delete(m.path); }
      setTrails((t) => new Map([...t, ...found]));
      const to = lost.length === 1 ? moved[0]?.changes[0]?.path : undefined, some = moved.length > 0;
      const words = [to ? `Found “${short(to)}” in ${placeOf(to)}.` : some ? `Found ${moved.length.toLocaleString("en-US")} of ${lost.length.toLocaleString("en-US")}.` : "", moved.length < lost.length && !whole ? "Not every folder could be looked at." : ""].filter(Boolean).join(" ");
      if (some) setLast({ words, changes: moved.flatMap((p) => p.changes) });
      setSaid(words || "Not found by its name and size.");
    } catch { if (live.current) setSaid("Files could not look through this workspace. Try again."); }
    finally { if (live.current) setSeeking([]); }
  };
  const use = async (m: Mark, lead: Lead) => {
    const changes = follow(m, lead);
    if ((await host.change(changes)).some((s) => s !== "done") || !live.current) return;
    took(m.path); const words = `The mark is on “${short(lead.path)}” now.`; setLast({ words, changes }); setSaid(words); focusNear(0);
  };

  const row = (m: Mark) => {
    const state = seen.get(m.path), name = leaf(m.path), late = m.day && dueWords(m.day, clock);
    if (state?.at === "gone") {
      const trail = trails.get(m.path), busy = seeking.includes(m.path);
      return <li key={m.path} class="flag-item flag-lost" data-path={m.path}>
        <MarkShape mark={m.mark} size={12} />
        <div class="flag-what"><bdi class="flag-name" title={m.path}>{name}</bdi><span class="flag-sub flag-away">No longer in <bdi>{placeOf(m.path)}</bdi></span>
          {trail && !trail.leads.length && <span class="flag-sub">Nothing here has its name or its size.</span>}
          {trail && trail.leads.length > 0 && <ul class="flag-leads">{trail.leads.map((lead) => <li key={lead.path}><span><bdi title={lead.path}>{leaf(lead.path) === name ? placeOf(lead.path) : lead.path}</bdi><small>{lead.why}</small></span><Button size="sm" label={`Use ${lead.path}`} onClick={() => void use(m, lead)}>Use this one</Button></li>)}</ul>}
          <div class="flag-acts">{busy ? <span class="flag-busy"><Spinner size={12} label="" /> Looking…</span> : !trail && <Button size="sm" label={`Find ${name}`} onClick={() => void find([m])}>Find it</Button>}
            <Button size="sm" label={`Remove the mark of ${name}`} onClick={() => void remove(m, `The mark of “${short(name)}” is removed.`)}>Remove mark</Button></div></div>
      </li>;
    }
    return <li key={m.path} class={`flag-item${host.selection === m.path ? " open" : ""}`} data-path={m.path}>
      <button type="button" class="flag-open" title={m.path} aria-current={host.selection === m.path ? "true" : undefined} onClick={() => host.open(m)}>
        <MarkShape mark={m.mark} size={12} />
        <span class="flag-what"><bdi class="flag-name">{name}</bdi>
          <span class="flag-sub">{by === "day" && <span>{nameOf(m.mark, names)}</span>}{m.words && <bdi>{m.words}</bdi>}<span class="flag-where"><span class="sr-only">in </span><bdi>{placeOf(m.path)}</bdi></span></span></span>
        {late && <span class="flag-day-said" data-past={late.endsWith("late") ? "" : undefined} title={m.day && fullDay(m.day, clock)}>{late}</span>}
      </button>
      <span class="flag-tools"><IconButton icon="edit" size={14} label={`Change the mark on ${name}`} haspopup="dialog" onClick={(e) => host.edit(m, e.currentTarget as HTMLElement)} />
        <IconButton icon="check" size={15} label={`Done with ${name}`} title="Done" onClick={() => void remove(m, `“${short(name)}” is done.`)} /></span>
    </li>;
  };
  let room = more;
  const chosen = host.selection ? marks.get(host.selection) : undefined;
  return <section ref={box} class={`flags-page${host.covered ? " hidden-narrow" : ""}`} aria-label="Marked files" data-mini-region="marked" data-mini-region-label="Marked files" onKeyDown={onKey}>
    <header class="flags-top"><h2>Marked</h2>{all.length > 0 && <span class="flags-count">{all.length.toLocaleString("en-US")}</span>}<span class="toolbar-grow" />
      {all.length > 0 && <Segmented label="Group by" kind="choice" value={by} onChange={(v) => { setBy(v); setMore(ROWS); }} items={[{ value: "day", label: "By day" }, { value: "mark", label: "By mark" }]} />}
      {all.length > 0 && <IconButton icon="tag" label="Names of the marks" haspopup="dialog" expanded={!!naming} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setNaming({ x: Math.max(0, r.right - 280), y: r.bottom + 4 }); }} />}
      <IconButton icon="x" label="Close and show the files" onClick={host.close} /></header>
    {used.length > 1 && <ChipGroup class="flags-chips" label="Show one mark">{used.map((m) => <Chip key={m.id} lead={<MarkShape mark={m.id} />} pressed={filter === m.id} count={m.n.toLocaleString("en-US")} onClick={() => { setOnly(filter === m.id ? undefined : m.id); setMore(ROWS); }}>{nameOf(m.id, names)}</Chip>)}</ChipGroup>}
    <span class="sr-only" role="status">{said}</span>
    {all.length === 0 ? <div class="flags-body"><EmptyPanel size="compact" icon="flag" title="Nothing is marked" body="Choose “Mark…” in a file’s menu to find it here again." action={{ label: "Show the files", onClick: host.close }} /></div>
      : <div class="flags-body flag-rows mini-scroll-fade">
        {gone.length > 1 && <div class="flags-gone"><span>{plural(gone.length, "marked file is", "marked files are")} not where they were.</span>{seeking.length ? <span class="flag-busy"><Spinner size={12} label="" /> Looking…</span> : <Button size="sm" onClick={() => void find(gone)}>{gone.every((m) => trails.has(m.path)) ? "Look again" : "Find them"}</Button>}</div>}
        {groups.map((g) => { const items = g.items.slice(0, Math.max(0, room)); room -= g.items.length; return items.length > 0 && <section key={g.id} aria-label={g.title}>
          <h3>{g.mark && <MarkShape mark={g.mark} />}{g.title}<span class="num">{g.items.length.toLocaleString("en-US")}</span></h3><ul>{items.map(row)}</ul></section>; })}
        {total > more && <p class="flags-more"><LinkButton onClick={() => { if (total <= more + ROWS) focusNear(more); /* The button goes with the last of them. */ setMore((n) => n + ROWS); }}>{`Show ${Math.min(ROWS, total - more).toLocaleString("en-US")} more`}</LinkButton></p>}
        {trashed > 0 && <p class="flags-more">{plural(trashed, "marked item is", "marked items are")} in Trash. <LinkButton size="inline" onClick={host.openTrash}>Open Trash</LinkButton></p>}
      </div>}
    {(last || (chosen && !narrow)) && <footer class="flags-foot">{last ? <><span>{last.words}</span><Button size="sm" onClick={() => void undo()}>Undo</Button><IconButton icon="x" size={13} label="Dismiss" onClick={() => { setLast(undefined); focusNear(0); }} /></>
      : chosen && <><span class="toolbar-grow" /><Button size="sm" icon="folder" onClick={() => host.show(chosen)}>Show in its folder</Button></>}</footer>}
    {naming && <Popover {...naming} width={280} role="dialog" modal label="Names of the marks" onClose={() => setNaming(undefined)}><NamesForm names={names} onSave={(next) => { host.setNames(next); setNaming(undefined); }} /></Popover>}
  </section>;
}
