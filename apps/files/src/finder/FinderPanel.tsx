// Find a file (Labs): the panel. One field that also reads plain phrases, four filters that show what it understood, and the files that
// fit. It stands where the file list stands, so a file opens beside the results.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, IconButton, LinkButton, MenuItem, MenuSep, Popover, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { focusFell } from "../focus";
import { followFolder } from "../followFolder";
import { openBytes } from "../kinds/read";
import { pathSafety, WORKSPACE } from "../policy";
import { homeDates, homeWeek } from "@mini/types/region";
import { midnight, spanWords, type Clock } from "./dates";
import { addKept, KEPT_KEY, MAX_KEPT, MAX_NAME, nameFor, noFilters, oddKept, queryOf, readKept, sameSearch, summaryOf, type Asked, type Kept } from "./kept";
import { officeText, textOf } from "./inside";
import { createLook, lookedWords, type Look } from "./look";
import { arrange, fitsFilters, isEmpty, KINDS, kindOf, kindWords, missingWords, plural, rootLengthOf, SIZES, SORTS, starters, whenOf, type Kind, type KindPick, type Query, type WhenPick } from "./model";
import { understand, without, type Part } from "./phrases";
import { optionId, Results } from "./Results";
import type { Held } from "./useFinder";
import { fold, holds } from "./words";
import "./finder.css";

export interface FinderHost {
  held: Held;
  folder: string;
  listed: unknown;
  narrow: boolean;
  covered: boolean;
  selection: string | null;
  unsaved: () => boolean;
  open: (path: string, words?: string) => void;
  show: (path: string) => void;
  close: () => void;
  /** Throws once another workspace is open. */
  here: () => void;
}

const bytesOf = (base64: string): Uint8Array => {
  const bin = atob(base64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};
const makeLook = (here: () => void, workspace: string | undefined): Look => createLook({
  list: async (folder) => { here(); return api.list(folder); },
  read: async (path) => { here(); return pathSafety(path).blocked ? undefined : textOf(bytesOf(await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" }))); },
  office: async ({ path, size }) => { here(); return officeText(path, size, openBytes(path, workspace).range); },
  breathe: () => new Promise((done) => setTimeout(done, 0)),
});
const clockNow = (): Clock => ({ now: Date.now(), firstDay: homeWeek().first, locale: homeDates() || undefined });
const placeName = (path: string) => path ? path.slice(path.lastIndexOf("/") + 1) : "Workspace";

type Menu = { at: "kind" | "when" | "dates-before" | "dates-between" | "size" | "in" | "sort" | "keep"; x: number; y: number };
/** How long typing rests before the files are looked at, and how long the keys rest before a file opens. */
const TYPED_MS = 160, MOVED_MS = 130, SAID_MS = 700, STALE_MS = 4000;

/** Two dates, or one. */
function Dates({ two, start, onDone }: { two: boolean; start?: WhenPick; onDone: (pick: WhenPick) => void }) {
  const [a, setA] = useState(start?.t === "between" && two ? start.from : start?.t === "before" && !two ? start.date : ""), [b, setB] = useState(start?.t === "between" && two ? start.to : "");
  const pick: WhenPick | undefined = two ? a && b ? { t: "between", from: a, to: b } : undefined : a ? { t: "before", date: a } : undefined;
  return <form class="finder-form" onSubmit={(e) => { e.preventDefault(); if (pick) onDone(pick); }}>
    {two ? <div class="finder-two"><Field label="From" type="date" value={a} onInput={setA} /><Field label="To" type="date" value={b} onInput={setB} /></div> : <Field label="Changed before" type="date" value={a} onInput={setA} />}
    <Button type="submit" kind="primary" size="sm" disabled={!pick}>Show these files</Button>
  </form>;
}

/** A name for a search. */
function Keep({ start, full, onKeep }: { start: string; full: boolean; onKeep: (name: string) => void }) {
  const [name, setName] = useState(start);
  if (full) return <div class="finder-form"><p>You have kept {MAX_KEPT} searches, which is as many as there is room for. Remove one to keep another.</p></div>;
  return <form class="finder-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onKeep(name.trim().slice(0, MAX_NAME)); }}>
    <Field label="Name" value={name} onInput={setName} />
    <Button type="submit" kind="primary" size="sm" disabled={!name.trim()}>Keep search</Button>
  </form>;
}

export function FinderPanel({ host }: { host: FinderHost }) {
  const { held, narrow } = host;
  const [look] = useState<Look>(() => held.look ??= makeLook(host.here, held.workspace));
  const [found, setFound] = useState(look.state);
  useEffect(() => {
    setFound(look.state);
    const off = look.on(() => setFound(look.state));
    // Closed, it reads nothing more. What it knows is kept, and it goes on from there when it opens again.
    return () => { off(); look.rest(); };
  }, [look]);
  const [asked, setAsked] = useState<Asked>({ text: held.text, kinds: held.kinds, when: held.when, size: held.size });
  const [root, setRoot] = useState(held.root), [sort, setSort] = useState(held.sort), [cursor, setCursor] = useState(held.cursor), [moved, setMoved] = useState(0);
  Object.assign(held, asked, { when: asked.when, size: asked.size, root, sort, cursor });
  const [composing, setComposing] = useState(false), [menu, setMenu] = useState<Menu>();
  const box = useRef<HTMLElement>(null), field = useRef<HTMLInputElement>(null), id = useId();
  const change = (next: Partial<Asked>) => setAsked((a) => ({ ...a, ...next }));

  // The day is part of every "this week": over midnight they are worked out again.
  const today = midnight(Date.now()), clock = useMemo(clockNow, [today, asked, found.hits]);
  const phrase = useMemo(() => understand(asked.text, clock), [asked.text, today]);
  const query = useMemo(() => queryOf(asked, clock), [asked, today]);
  const blank = noFilters(asked);

  // ---- looking
  const first = useRef(true);
  /** The question the results on screen answer: a moment behind what is typed. */
  const [answered, setAnswered] = useState<{ query?: Query; blank: boolean }>({ blank: true }), start = blank || answered.blank;
  useEffect(() => {
    if (composing) return;
    const go = () => { look.ask(root, query); setAnswered({ query, blank }); };
    if (first.current) { first.current = false; go(); return; }
    const timer = setTimeout(go, TYPED_MS);
    return () => clearTimeout(timer);
  }, [query, root, composing, look]);
  useEffect(() => {
    if (look.listedAt() && Date.now() - look.listedAt() > STALE_MS) look.recheck();
    // The host tells of changes in the folder itself; the folders inside it are looked at again when the window comes back.
    const back = () => { if (document.visibilityState !== "hidden" && Date.now() - look.listedAt() > STALE_MS) look.recheck(); };
    document.addEventListener("visibilitychange", back);
    // Files already follows the open folder; another one is followed here. The host allows an app only so many.
    const off = root === host.folder ? () => {} : followFolder(root, { watch: (path, fn) => mini.fs.watch(path, fn), refresh: () => { if (Date.now() - look.listedAt() > 500) look.recheck(); }, listing: () => look.state.phase === "listing" });
    return () => { document.removeEventListener("visibilitychange", back); off(); };
  }, [look, root]);
  const seen = useRef(host.listed);
  useEffect(() => { if (seen.current !== host.listed) { seen.current = host.listed; if (root === host.folder && Date.now() - look.listedAt() > 500) look.recheck(); } }, [host.listed]);
  useEffect(() => { field.current?.focus({ preventScroll: true }); field.current?.select(); }, []);

  // ---- kept searches
  const [kept, setKept] = useState<readonly Kept[]>([]), [gone, setGone] = useState<{ one: Kept; at: number }>();
  const { workspace } = held;
  useEffect(() => { let live = true; mini.kv.get(KEPT_KEY, workspace).then((v) => { if (live) setKept(readKept(v)); }, () => {}); return () => { live = false; }; }, [workspace]);
  /** Changes the list as it is stored now, so another window's change is not lost. */
  const store = async (next: (all: Kept[]) => Kept[] | undefined): Promise<boolean> => {
    try {
      for (let turn = 0; turn < 4; turn++) {
        host.here();
        const was = await mini.kv.get(KEPT_KEY, workspace), odd = oddKept(was);
        if (!odd) { mini.ui.toastError("Your kept searches could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring them back."); return false; }
        const all = next(readKept(was));
        if (!all) return false;
        const value = { v: 1, items: [...all, ...odd] };
        if (!mini.kv.compareExchange) await mini.kv.set(KEPT_KEY, value, workspace);
        else if (!await mini.kv.compareExchange(KEPT_KEY, was, value, workspace)) continue;
        setKept(all);
        return true;
      }
    } catch { /* Said below. */ }
    mini.ui.toastError("Files could not change your kept searches. Try again.");
    return false;
  };
  // The removed search took its button with it: the keyboard goes to Undo, which stands in its place.
  useLayoutEffect(() => { if (gone && focusFell()) box.current?.querySelector<HTMLElement>(".finder-undo button")?.focus({ preventScroll: true }); }, [gone]);
  const isKept = kept.some((k) => sameSearch(k, { ...asked, root }));

  // ---- the results
  const rows = useMemo(() => start ? [] : arrange(found.hits, sort, clock), [start, found.hits, sort, today]);
  const paths = useMemo(() => rows.flatMap((r) => r.t === "hit" ? [r.hit.file.path] : []), [rows]);
  // A month may have been found in the name, so it is marked there too. A lone "3" would be marked everywhere.
  const marks = useMemo(() => [...query.words, ...(query.when?.or ?? []).filter((w) => w.length > 2)], [query]);
  const lines = useMemo(() => new Map(found.hits.map((h) => [h.file.path, h.line])), [found.hits]);
  const waiting = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(waiting.current), []);
  /** The word a file is opened at: the first one its line holds. */
  const wordIn = (path: string) => { const line = lines.get(path), folded = line && fold(line); return folded ? query.words.find((w) => holds(folded, w)) : undefined; };
  const open = (path: string) => { clearTimeout(waiting.current); setCursor(path); host.open(path, wordIn(path)); };
  const move = (path: string) => {
    setCursor(path); setMoved((n) => n + 1);
    clearTimeout(waiting.current);
    // A wide preview follows the keys. A narrow one would cover the list, and edits that are not saved stay where they are.
    if (!narrow && !host.unsaved()) waiting.current = setTimeout(() => open(path), MOVED_MS);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229 || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || !paths.length) return;
    const at = cursor === undefined ? -1 : paths.indexOf(cursor), last = paths.length - 1, inField = e.target === field.current;
    const to = e.key === "ArrowDown" ? Math.min(last, at + 1) : e.key === "ArrowUp" ? Math.max(0, at - 1) : e.key === "PageDown" ? Math.min(last, Math.max(0, at) + 8) : e.key === "PageUp" ? Math.max(0, at - 8)
      : !inField && e.key === "Home" ? 0 : !inField && e.key === "End" ? last : undefined;
    const path = to === undefined ? undefined : paths[to];
    if (path !== undefined) { e.preventDefault(); move(path); return; }
    if (e.key === "Enter" || (e.key === " " && !inField)) { const now = paths[Math.max(0, at)]; if (now !== undefined) { e.preventDefault(); open(now); } }
  };
  const chosen = cursor !== undefined && paths.includes(cursor) ? cursor : undefined;

  // Said once it rests, not for every file that arrives.
  const [said, setSaid] = useState("");
  const pending = answered.query !== query, working = found.phase !== "idle" || pending, tally = plural(paths.length, "file");
  useEffect(() => { const timer = setTimeout(() => setSaid(start ? "" : paths.length ? `${tally} found${working ? " so far" : ""}` : working ? "" : "No file fits"), SAID_MS); return () => clearTimeout(timer); }, [start, tally, working]);

  // ---- the filters: one value each, whether it was typed or chosen
  const openMenu = (at: Menu["at"], e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ at, x: at === "sort" || at === "keep" ? Math.max(0, r.right - MENU_W) : r.left, y: r.bottom + 4 }); };
  const closeMenu = () => { const at = menu?.at; setMenu(undefined); if (at) setTimeout(() => box.current?.querySelector<HTMLElement>(`[data-finder="${at.startsWith("dates") ? "when" : at}"] button`)?.focus({ preventScroll: true }), 0); };
  const plainText = (part: Part) => without(asked.text, phrase, part);
  const setKinds = (kinds: KindPick[]) => change({ kinds, text: plainText("kind") });
  const setWhen = (when?: WhenPick) => change({ when, text: plainText("when") });
  const setSize = (size?: string) => change({ size, text: plainText("size") });
  const known = useMemo(() => found.listed ? look.known(root) : undefined, [found.listed, found.seen, found.phase, root]);
  const kindCounts = useMemo(() => { const n = new Map<Kind, number>(); for (const f of known ?? []) { const k = kindOf(f.name); n.set(k, (n.get(k) ?? 0) + 1); } return n; }, [known]);
  const begin = useMemo(() => start && known ? starters(known, clock) : [], [start, known, today]);

  const chip = (at: "kind" | "when" | "size", empty: string, name: string, value: string | undefined, title: string | undefined, clear: () => void) => {
    const about = menu?.at === at || (at === "when" && menu?.at.startsWith("dates"));
    return <span class="finder-chip" data-finder={at}>{value === undefined
      ? <Chip expanded={!!about} haspopup="menu" onClick={(e) => openMenu(at, e)} count={<Icon name="down" size={12} />}>{empty}</Chip>
      : <Chip class="finder-on" label={`${name}: ${value}`} title={title} expanded={!!about} haspopup="menu" onClick={(e) => openMenu(at, e)} onRemove={clear} removeLabel={`Remove ${value}`}>{value}</Chip>}</span>;
  };

  // ---- when nothing fits: which one thing to leave out
  const ways = useMemo(() => {
    if (blank || working || paths.length || !known) return [];
    const length = rootLengthOf(root), count = (q: Query) => { let n = 0; for (const f of known) if (fitsFilters(f, q, length) && !missingWords(f, q.words, length).length) n++; return n; };
    const all: { key: string; label: string; n: number; go: () => void }[] = [];
    const add = (key: string, label: string, q: Query, go: () => void) => { const n = isEmpty(q) ? 0 : count(q); if (n) all.push({ key, label, n, go }); };
    if (query.kinds.length) add("kind", "Any kind", { ...query, kinds: [] }, () => setKinds([]));
    if (query.when) add("when", "Any time", { ...query, when: undefined }, () => setWhen());
    if (query.size) add("size", "Any size", { ...query, size: undefined }, () => setSize());
    if (query.words.length > 1) for (const [i, w] of query.words.entries()) add(`w${w}`, `Without “${phrase.words[i]?.text ?? w}”`, { ...query, words: query.words.filter((x) => x !== w) }, () => change({ text: phrase.words.filter((x) => x.text !== w).map((x) => x.quoted ? `"${x.text}"` : x.text).concat(phrase.taken.map((t) => asked.text.slice(t.from, t.to))).join(" ") }));
    return all.sort((a, b) => b.n - a.n).slice(0, 4);
  }, [blank, working, paths.length, known, query]);

  const onlyWords = !query.kinds.length && !query.when && !query.size;
  const words = lookedWords(found, query.words.length > 0);
  const again = () => { look.recheck(); };
  const menus = menu && ({
    kind: () => <Popover {...menu} width={MENU_W} role="menu" label="Kind of file" onClose={closeMenu}>
      <MenuItem check={!query.kinds.length} onClick={() => { setKinds([]); closeMenu(); }}>Any kind</MenuItem><MenuSep />
      {KINDS.filter((k) => !known || kindCounts.get(k.id) || query.kinds.includes(k.id)).map((k) => { const on = query.kinds.includes(k.id);
        return <MenuItem key={k.id} icon={k.icon} check={on} sub={known ? (kindCounts.get(k.id) ?? 0).toLocaleString("en-US") : undefined} onClick={() => setKinds(on ? query.kinds.filter((x) => x !== k.id) : [...query.kinds, k.id])}>{k.label}</MenuItem>; })}
    </Popover>,
    when: () => <Popover {...menu} width={MENU_W} role="menu" label="When it changed" onClose={closeMenu}>
      <MenuItem check={!query.when} onClick={() => { setWhen(); closeMenu(); }}>Any time</MenuItem><MenuSep />
      {(["today", "week", "month", "year"] as const).map((t) => { const w = whenOf({ t }, clock); return w && <MenuItem key={t} check={query.when?.label === w.label} sub={t === "today" ? undefined : spanWords(w, clock).replace(/^S/, "s")} onClick={() => { setWhen({ t }); closeMenu(); }}>{w.label}</MenuItem>; })}<MenuSep />
      <MenuItem icon="cal" onClick={() => setMenu({ ...menu, at: "dates-before" })}>Before a date…</MenuItem>
      <MenuItem icon="cal" onClick={() => setMenu({ ...menu, at: "dates-between" })}>Between two dates…</MenuItem>
    </Popover>,
    "dates-before": () => <Popover key="before" {...menu} width={MENU_W} role="dialog" modal label="Before a date" onClose={closeMenu}><Dates two={false} start={asked.when} onDone={(pick) => { setWhen(pick); closeMenu(); }} /></Popover>,
    "dates-between": () => <Popover key="between" {...menu} width={320} role="dialog" modal label="Between two dates" onClose={closeMenu}><Dates two start={asked.when} onDone={(pick) => { setWhen(pick); closeMenu(); }} /></Popover>,
    size: () => <Popover {...menu} width={MENU_W} role="menu" label="Size" onClose={closeMenu}>
      <MenuItem check={!query.size} onClick={() => { setSize(); closeMenu(); }}>Any size</MenuItem><MenuSep />
      {SIZES.map((s) => <MenuItem key={s.id} check={query.size?.label === s.size.label} onClick={() => { setSize(s.id); closeMenu(); }}>{s.size.label}</MenuItem>)}
    </Popover>,
    in: () => <Popover {...menu} width={MENU_W} role="menu" label="Where to look" onClose={closeMenu}>
      {[...new Set([host.folder, root])].filter(Boolean).map((p) => <MenuItem key={p} icon="folder" check={root === p} sub={p === host.folder ? "This folder" : undefined} onClick={() => { setRoot(p); closeMenu(); }}>{placeName(p)}</MenuItem>)}
      <MenuItem icon="layers" check={!root} onClick={() => { setRoot(""); closeMenu(); }}>Everywhere here</MenuItem>
    </Popover>,
    sort: () => <Popover {...menu} width={MENU_W} role="menu" label="Order" onClose={closeMenu}>{SORTS.map((s) => <MenuItem key={s.id} check={sort === s.id} onClick={() => { setSort(s.id); closeMenu(); }}>{s.label}</MenuItem>)}</Popover>,
    keep: () => <Popover {...menu} width={MENU_W} role="dialog" modal label="Keep this search" onClose={closeMenu}><Keep start={nameFor(asked, clock)} full={kept.length >= MAX_KEPT} onKeep={(name) => {
      closeMenu();
      void store((all) => addKept(all, { ...asked, text: asked.text.trim(), id: crypto.randomUUID(), name, root })).then((ok) => { if (ok) { mini.ui.toast(`“${name}” is kept. It shows when Find a file opens.`); field.current?.focus({ preventScroll: true }); } });
    }} /></Popover>,
  })[menu.at]();

  const run = useCallback((next: Asked & { root?: string }) => { setAsked({ text: next.text, kinds: next.kinds, when: next.when, size: next.size }); if (next.root !== undefined) setRoot(next.root); field.current?.focus({ preventScroll: true }); }, []);
  const saved = kept.map((k, i) => <li key={k.id} class="finder-saved">
    <button type="button" class="finder-pick" onClick={() => run(k)}><Icon name="bookmark" size={14} /><span class="finder-what"><bdi class="finder-name">{k.name}</bdi><bdi class="finder-where">{[summaryOf(k, clock).replace(/^\p{L}/u, (c) => c.toUpperCase()), k.root && `in ${placeName(k.root)}`].filter(Boolean).join(", ")}</bdi></span></button>
    <IconButton icon="x" size={13} label={`Remove ${k.name}`} onClick={() => void store((all) => all.filter((x) => x.id !== k.id)).then((ok) => { if (ok) setGone({ one: k, at: i }); })} /></li>);
  if (gone) saved.splice(gone.at, 0, <li key="gone" class="finder-undo"><span role="status">“{gone.one.name}” is removed</span><LinkButton label={`Undo removing ${gone.one.name}`} onClick={() => void store((all) => all.length >= MAX_KEPT ? undefined : [...all.slice(0, gone.at), gone.one, ...all.slice(gone.at)]).then((ok) => { if (ok) { setGone(undefined); field.current?.focus({ preventScroll: true }); } })}>Undo</LinkButton></li>);
  const failed = found.failed !== undefined;
  return <section ref={box} class={`finder${host.covered ? " hidden-narrow" : ""}`} aria-label="Find a file" data-mini-region="finder" data-mini-region-label="Find a file"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); host.close(); } }}>
    <header class="finder-top"><h2>Find a file</h2><span class="toolbar-grow" />
      {!blank && (isKept ? <span class="finder-kept"><Icon name="check" size={12} /> Kept</span> : <span data-finder="keep"><Button size="sm" kind="ghost" icon="bookmark" haspopup="dialog" expanded={menu?.at === "keep"} onClick={(e) => openMenu("keep", e)}>Keep search</Button></span>)}
      <IconButton icon="x" label="Close and show the files" onClick={host.close} /></header>
    <label class="search-row finder-field"><Icon name="search" size={14} /><input ref={field} value={asked.text} maxLength={300} placeholder="What do you remember about it?" aria-label="What do you remember about the file?" autoComplete="off" spellcheck={false}
      role="combobox" aria-autocomplete="list" aria-expanded={paths.length > 0} aria-controls={paths.length ? `${id}-list` : undefined} aria-activedescendant={chosen === undefined ? undefined : optionId(`${id}-list`, chosen)}
      onInput={(e) => change({ text: e.currentTarget.value })} onCompositionStart={() => setComposing(true)} onCompositionEnd={(e) => { setComposing(false); change({ text: e.currentTarget.value }); }} onKeyDown={onKey} />
      {!blank && <IconButton icon="x" size={13} label="Start over" onClick={() => run({ text: "", kinds: [] })} />}</label>
    <ChipGroup class="finder-chips" label="What is known about it">
      {chip("kind", "Kind", "Kind", query.kinds.length ? kindWords(query.kinds) : undefined, undefined, () => setKinds([]))}
      {chip("when", "Changed", "Changed", query.when && (query.when.or ? `${query.when.label}, or in the name` : query.when.label), query.when && `Changed: ${spanWords(query.when, clock)}`, () => setWhen())}
      {chip("size", "Size", "Size", query.size?.label, undefined, () => setSize())}
      {(host.folder || root) && <span class="finder-chip" data-finder="in"><Chip icon={root ? "folder" : "layers"} expanded={menu?.at === "in"} haspopup="menu" label={`Look in: ${root ? placeName(root) : "everywhere here"}`} title={root || undefined} onClick={(e) => openMenu("in", e)} count={<Icon name="down" size={12} />}>{root ? placeName(root) : "Everywhere here"}</Chip></span>}
    </ChipGroup>
    <span class="sr-only" role="status">{said}</span>
    {failed ? <div class="finder-body"><EmptyPanel size="compact" kind="error" title="Files could not look in this folder" body={explain(found.failed)} action={{ label: "Try again", icon: "refresh", onClick: again }} secondary={root ? { label: "Look everywhere here", onClick: () => setRoot("") } : undefined} /></div>
      : start ? <div class="finder-body mini-scroll-fade">
        <p class="finder-hint">A part of the name, a word inside it, what kind of file it was, or when it changed. You can say it plainly: <em>“pdf from last week”</em>, <em>“pictures over 5 MB”</em> or <em>“spreadsheet invoice march”</em>.</p>
        {saved.length > 0 && <section aria-label="Kept searches"><h3>Kept searches</h3><ul>{saved}</ul></section>}
        {begin.length > 0 ? <section aria-label="Ways to begin"><h3>Start with</h3><ul>{begin.map((s) => <li key={s.label}><button type="button" class="finder-pick" onClick={() => run({ text: "", kinds: s.kinds, when: s.when, size: s.size })}><Icon name={s.icon} size={14} /><span class="finder-name">{s.label}</span><span class="finder-count">{plural(s.count, "file")}</span></button></li>)}</ul></section>
          : found.phase === "listing" && <p class="finder-wait"><Spinner size={12} label="" /> Looking at what is here…</p>}
      </div>
      : paths.length ? <>
        <div class="finder-bar"><span class="num">{tally}{found.phase !== "idle" ? " so far" : ""}</span><span class="toolbar-grow" /><span data-finder="sort"><LinkButton tone="muted" haspopup="menu" expanded={menu?.at === "sort"} trailingIcon="down" label={`Order: ${SORTS.find((s) => s.id === sort)?.label}`} onClick={(e) => openMenu("sort", e)}>{SORTS.find((s) => s.id === sort)?.label}</LinkButton></span></div>
        <Results id={`${id}-list`} rows={rows} words={marks} root={root} cursor={cursor} moved={moved} open={host.selection} onPick={open} onKey={onKey} />
      </>
      : <div class="finder-body">{working || found.root !== root ? <p class="finder-wait"><Spinner size={12} label="" /> {found.phase === "reading" ? "Nothing by name. Looking inside files…" : "Looking…"}</p>
        : <EmptyPanel size="compact" icon="search" title={!found.seen ? "There are no files here" : onlyWords ? `No file with “${phrase.words.map((w) => w.text).join(" ")}”` : "No file fits all of this"} body={!found.seen ? undefined : ways.length ? "Leave one thing out:" : "Try another word, or only a part of it."}
          actions={<>{ways.map((w) => <Button key={w.key} size="sm" onClick={() => { w.go(); field.current?.focus({ preventScroll: true }); }}>{w.label}<span class="finder-n num">{w.n.toLocaleString("en-US")}</span></Button>)}{root && <Button size="sm" icon="layers" onClick={() => { setRoot(""); field.current?.focus({ preventScroll: true }); }}>Look everywhere here</Button>}</>} />}</div>}
    {!failed && <footer class="finder-foot">
      <p>{found.phase !== "idle" && <Spinner size={12} label="" />}<span>{found.seen || found.phase !== "idle" ? `${words.main}.` : ""}{!start && words.more.length > 0 && ` ${words.more.join(" ")}`}{found.stopped && found.phase === "idle" && <> <LinkButton size="inline" onClick={again}>Look again</LinkButton></>}</span></p>
      {found.phase !== "idle" && <Button size="sm" onClick={() => { look.stop(); field.current?.focus({ preventScroll: true }); }}>Stop</Button>}
      {chosen !== undefined && !blank && <Button size="sm" icon="folder" onClick={() => host.show(chosen)}>Show in its folder</Button>}
    </footer>}
    {menus}
  </section>;
}
const MENU_W = 248;
