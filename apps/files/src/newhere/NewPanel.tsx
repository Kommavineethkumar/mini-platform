// What is new here (Labs): the page. One sentence, since when, and what came in, changed, was renamed or went away, by day, in this
// folder and the ones inside it. It stands where the file list stands, so a file opens beside it.
import type { MutableRef } from "preact/hooks";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Chip, ChipGroup, EmptyPanel, Field, Icon, IconButton, LinkButton, MenuItem, Popover, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { formatBytes } from "../core";
import { dayOfField, midnight, shortDay, unitSpan } from "../finder/dates";
import { parentPath } from "../policy";
import type { Keep } from "./keep";
import { compare, lookThrough, type Looked } from "./look";
import { arrange, countKinds, headline, KINDS, leafOf, momentWords, plural, sinceWords, whatWords, type Change, type Kind, type Listed, type Since } from "./model";
import { NewList } from "./NewList";
import { clockNow, type Session } from "./useNewHere";
import "../finder/finder.css";

export interface NewHost {
  folder: string;
  keep: Keep;
  session: MutableRef<Session | undefined>;
  listed: readonly Listed[] | undefined;
  narrow: boolean;
  covered: boolean;
  selection: string | null;
  unsaved: () => boolean;
  open: (path: string) => void;
  show: (path: string, kind: "file" | "dir") => void;
  trash: () => void;
  close: () => void;
  /** Throws once another workspace is open. */
  here: () => void;
}

const STALE_MS = 4000, MOVED_MS = 130, MENU_W = 256;
const nameOf = (folder: string) => folder ? leafOf(folder) : "Workspace";

function Day({ onDone }: { onDone: (date: string) => void }) {
  const [date, setDate] = useState(""), at = dayOfField(date), late = at !== undefined && at > Date.now();
  return <form class="finder-form" onSubmit={(e) => { e.preventDefault(); if (at !== undefined && !late) onDone(date); }}>
    <Field label="Since the start of" type="date" value={date} onInput={setDate} />
    {late && <p role="alert">That day is still to come.</p>}
    <Button type="submit" kind="primary" size="sm" disabled={at === undefined || late}>Show since this day</Button>
  </form>;
}

type Stage = { t: "looking" } | { t: "done" } | { t: "failed"; error: unknown };

export function NewPanel({ host }: { host: NewHost }) {
  const { folder, keep, narrow } = host, id = useId();
  const [looked, setLooked] = useState<Looked>(), [stage, setStage] = useState<Stage>({ t: "looking" }), [run, setRun] = useState(0);
  const [since, setSince] = useState<Since>({ t: "look" }), [kind, setKind] = useState<Kind>(), [menu, setMenu] = useState<{ at: "since" | "day"; x: number; y: number }>();
  const [cursor, setCursor] = useState<string>(), [moved, setMoved] = useState(0), [turn, setTurn] = useState(0), [said, setSaid] = useState("");
  const [inTrash, setInTrash] = useState<{ path: string; words: string }>();
  const box = useRef<HTMLElement>(null), title = useRef<HTMLHeadingElement>(null), stop = useRef<() => void>(() => {});
  /** When the last look ended; and folders that Files began to keep because of this page. */
  const endedAt = useRef(0), begun = useRef(0), quietly = useRef(false);
  const now = useRef(host);
  now.current = host;
  useEffect(() => keep.on(() => setTurn((n) => n + 1)), [keep]);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, []);

  // ---- looking
  useEffect(() => {
    let live = true, stopped = false, drawn = Date.now(), cost = 0;
    const quiet = quietly.current;
    quietly.current = false;
    if (!quiet) setStage({ t: "looking" });
    stop.current = () => { stopped = true; };
    lookThrough(folder, {
      list: (path) => { now.current.here(); return api.list(path); },
      stopped: () => !live || stopped,
      progress: (so) => {
        if (quiet || !live || Date.now() - drawn < 400 + cost * 6) return;
        const at = Date.now();
        setLooked({ ...so, lists: new Map(so.lists) });
        cost = Date.now() - at; drawn = Date.now();
      },
    }).then((all) => {
      if (!live) return;
      // Folders it had not looked at before: from now on it can tell there too.
      if (all.ended === "all") for (const [path, items] of all.lists) if (!keep.folders.has(path) && keep.begin(path, items, all.at)) begun.current++;
      endedAt.current = Date.now();
      setLooked(all); setStage({ t: "done" });
    }, (error) => { if (live && !quiet) { setLooked(undefined); setStage({ t: "failed", error }); } });
    return () => { live = false; };
  }, [folder, keep, run]);
  const again = (quiet: boolean) => { quietly.current = quiet; setRun((n) => n + 1); };
  const busy = stage.t === "looking";
  // Something in the folder changed, or the person came back: it is looked through again while what is shown stays.
  const listed = useRef(host.listed);
  useEffect(() => { if (listed.current === host.listed) return; listed.current = host.listed; if (!busy && Date.now() - endedAt.current > 500) again(true); }, [host.listed]);
  const idle = useRef(false);
  idle.current = !busy;
  useEffect(() => mini.on("visibility", (visible) => { if (visible && idle.current && Date.now() - endedAt.current > STALE_MS) again(true); }), []);

  // ---- since when
  const clock = clockNow(), today = midnight(clock.now);
  const known = host.session.current?.folders ?? keep.folders, rec = known.get(folder);
  const moment = since.t === "look" ? undefined : since.t === "today" ? today : since.t === "week" ? unitSpan("week", 0, clock).from ?? today : dayOfField(since.date) ?? today;
  const from = moment ?? rec?.at ?? clock.now;
  const when = since.t === "today" ? "today" : since.t === "week" ? "this week" : since.t === "day" ? moment === today ? "today" : `since ${shortDay(from, clock)}` : sinceWords(from, clock);
  const found = useMemo(() => looked && compare(looked, { folders: known, log: keep.log, mine: keep.mine }, moment), [looked, known, turn, moment]);
  const all = found?.shown ?? [], counts = useMemo(() => countKinds(all), [found]), kinds = KINDS.filter((k) => counts[k.id]);
  const chosenKind = kind && counts[kind] ? kind : undefined;
  const rows = useMemo(() => arrange(chosenKind ? all.filter((c) => c.kind === chosenKind) : all, clock, from), [found, chosenKind, today, from]);
  const changes = useMemo(() => rows.flatMap((r) => r.t === "item" ? [r.change] : []), [rows]);
  const at = cursor === undefined ? -1 : changes.findIndex((c) => c.path === cursor), chosen = changes[at];
  /** Never looked at twice: there is nothing yet to compare with. */
  const first = since.t === "look" && !!rec && rec.at === rec.first && !all.length && !busy;

  /** Too large to be kept: only the dates of its files say anything. */
  const blind = since.t === "look" && !rec && !busy;

  // ---- acts
  const waiting = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(waiting.current), []);
  const pick = (c: Change) => { clearTimeout(waiting.current); setCursor(c.path); setInTrash(undefined); if (c.kind !== "gone" && !c.dir) host.open(c.path); };
  const go = (c: Change) => {
    setCursor(c.path); setMoved((n) => n + 1); setInTrash(undefined);
    clearTimeout(waiting.current);
    if (!narrow && !host.unsaved() && c.kind !== "gone" && !c.dir) waiting.current = setTimeout(() => now.current.open(c.path), MOVED_MS);
  };
  const onKey = useCallback((e: KeyboardEvent) => {
    if (e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented || !changes.length) return;
    const last = changes.length - 1, to = ({ ArrowDown: Math.min(last, at + 1), ArrowUp: Math.max(0, at - 1), PageDown: Math.min(last, Math.max(0, at) + 8), PageUp: Math.max(0, at - 8), Home: 0, End: last } as Record<string, number>)[e.key];
    const c = to === undefined ? undefined : changes[to];
    if (c) { e.preventDefault(); go(c); return; }
    if (e.key === "Enter" || e.key === " ") { const c = changes[Math.max(0, at)]; if (c) { e.preventDefault(); pick(c); } }
  }, [changes, at, narrow]);
  const lookInTrash = async (c: Change) => {
    setInTrash({ path: c.path, words: "Looking in Trash…" });
    try {
      const { items } = await api.trash(), name = leafOf(c.path);
      const hit = items.some((i) => i.from === c.path || c.path.startsWith(`${i.from}/`)) || items.some((i) => i.name === name && parentPath(i.from) === parentPath(c.path));
      setInTrash(hit ? undefined : { path: c.path, words: "It is not in Files’ Trash. It was deleted or moved some other way." });
      if (hit) now.current.trash();
    } catch (error) { setInTrash({ path: c.path, words: explain(error) }); }
  };
  const markSeen = () => {
    if (!looked || !found) return;
    // Always against the last look, whatever is shown just now.
    const look = compare(looked, { folders: keep.folders, log: [], mine: keep.mine });
    keep.commitAll(looked.lists, look.goneFolders, look.each.filter((c) => c.kind !== "touched"), looked.at);
    host.session.current = { folders: new Map(keep.folders), folder };
    setCursor(undefined); setKind(undefined); setTurn((n) => n + 1);
    setSaid("All marked as seen");
    title.current?.focus({ preventScroll: true });
  };
  const openMenu = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ at: "since", x: r.left, y: r.bottom + 4 }); };
  const closeMenu = () => { setMenu(undefined); setTimeout(() => box.current?.querySelector<HTMLElement>(".fresh-since button")?.focus({ preventScroll: true }), 0); };
  const choose = (next: Since) => { setSince(next); setKind(undefined); setCursor(undefined); setInTrash(undefined); closeMenu(); };

  const sentence = busy && !all.length ? `Looking for what is new in ${nameOf(folder)}` : first ? "From now on" : blind && !all.length ? "Files can’t tell what is new here" : headline(all, when);
  useEffect(() => { if (busy) return; const t = setTimeout(() => setSaid(sentence), 500); return () => clearTimeout(t); }, [busy, sentence]);
  const sinceLabel = since.t === "look" ? "Since you last looked" : since.t === "today" ? "Today" : since.t === "week" ? "This week" : `Since ${shortDay(from, clock)}`;
  const many = looked ? looked.lists.size - 1 : 0;
  const notes = [
    stage.t === "done" && looked && looked.ended !== "all" && (looked.ended === "stopped" ? "Stopped, so there may be more." : "There is more here than Files looks through at once. Open a folder inside it for the rest."),
    stage.t === "done" && !!looked?.failed && `${plural(looked.failed, "folder")} could not be read.`,
    since.t === "look" && !first && !!found?.strange && `${plural(found.strange, "folder")} inside ${found.strange === 1 ? "was" : "were"} new to Files: there it goes by the dates of the files.`,
    moment !== undefined && rec && rec.first > moment && `Files has kept track here ${sinceWords(rec.first, clock)}. Before that it goes by the dates of the files.`,
    moment !== undefined && keep.since > moment && "Some changes you had seen are too long ago to be listed.",
    !!found?.own && `${plural(found.own, "file")} you changed here ${found.own === 1 ? "is" : "are"} left out.`,
    keep.broken && "Files could not read what it kept, so it begins again now.",
    keep.letGo && "To stay small, Files has let go of the folders you opened longest ago.",
  ].filter((x): x is string => !!x);

  return <section ref={box} class={`finder fresh${host.covered ? " hidden-narrow" : ""}`} aria-label="What is new here" data-mini-region="new-here" data-mini-region-label="What is new here"
    onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !e.defaultPrevented) { e.preventDefault(); host.close(); } }}>
    <header class="finder-top"><span class="fresh-where"><Icon name="folder" size={13} /><bdi>{nameOf(folder)}</bdi></span><span class="toolbar-grow" /><IconButton icon="x" label="Close and show the files" onClick={host.close} /></header>
    <h2 ref={title} class="fresh-line" tabIndex={-1}>{sentence}</h2>
    <div class="fresh-bar"><span class="fresh-since"><Chip expanded={!!menu} haspopup="menu" label={`Since when: ${sinceLabel}`} onClick={openMenu} count={<Icon name="down" size={11} />}>{sinceLabel}</Chip></span><span class="toolbar-grow" />
      {since.t === "look" && all.length > 0 && !busy && <Button size="sm" icon="check" onClick={markSeen}>Mark all as seen</Button>}</div>
    {kinds.length > 1 && <ChipGroup class="finder-chips" label="What happened"><Chip pressed={!chosenKind} count={all.length} onClick={() => setKind(undefined)}>All</Chip>{kinds.map((k) => <Chip key={k.id} pressed={chosenKind === k.id} count={counts[k.id]} onClick={() => setKind(chosenKind === k.id ? undefined : k.id)}>{k.label}</Chip>)}</ChipGroup>}
    <span class="sr-only" role="status">{said}</span>
    {stage.t === "failed" ? <div class="finder-body"><EmptyPanel size="compact" kind="error" title="Files could not look through this folder" body={explain(stage.error)} action={{ label: "Try again", icon: "refresh", onClick: () => again(false) }} /></div>
      : changes.length ? <NewList id={`${id}-list`} rows={rows} root={folder} cursor={cursor} moved={moved} open={host.selection} clock={clock} onPick={pick} onKey={onKey} />
      : <div class="finder-body">{busy ? <p class="finder-wait"><Spinner size={12} label="" /> Comparing with what was here before…</p>
        : first ? <EmptyPanel size="compact" icon="clock" title="Nothing to compare with yet" body={`Files has just noted what is in ${nameOf(folder)}${many > 0 ? ` and the ${plural(many, "folder")} inside it` : ""}. Next time, this page says what came in, changed or went away.`} actions={<Button size="sm" onClick={() => choose({ t: "week" })}>Show files from this week</Button>} />
        : blind ? <EmptyPanel size="compact" icon="info" title="This folder is too large to keep in mind" body="Files can still show which files have a date in this week, or since a day." actions={<Button size="sm" onClick={() => choose({ t: "week" })}>Show files from this week</Button>} />
        : <EmptyPanel size="compact" icon="check" title={since.t === "look" ? "You are up to date" : "No changes in that time"} body={since.t === "look" ? "Nothing came in, changed or went away since you last looked." : undefined}
            actions={since.t === "look" ? <Button size="sm" onClick={() => choose({ t: "week" })}>Look back over this week</Button> : <Button size="sm" onClick={() => choose({ t: "look" })}>Since you last looked</Button>} />}</div>}
    {stage.t !== "failed" && <footer class="finder-foot fresh-foot">
      {chosen?.kind === "gone" ? <><p role="status"><span>{inTrash?.path === chosen.path ? inTrash.words : `${whatWords(chosen, formatBytes, folder)}.`}</span></p><Button size="sm" icon="trash" onClick={() => void lookInTrash(chosen)}>Look in Trash</Button></>
        : <><p>{busy && <Spinner size={12} label="" />}<span>{looked ? `Looked at ${plural(looked.files, "file")}${many > 0 ? ` in ${plural(many + 1, "folder")}` : ""}${busy ? " so far" : ""}.` : ""}{notes[0] && ` ${notes[0]}`}{notes.length > 1 && <details class="fresh-notes"><summary>More about this</summary>{notes.slice(1).join(" ")}</details>}{looked?.ended === "stopped" && !busy && <> <LinkButton size="inline" onClick={() => again(false)}>Look again</LinkButton></>}</span></p>
          {busy ? <Button size="sm" onClick={() => { stop.current(); title.current?.focus({ preventScroll: true }); }}>Stop</Button>
            : chosen && <Button size="sm" icon="folder" onClick={() => host.show(chosen.path, chosen.dir ? "dir" : "file")}>{chosen.dir ? "Open this folder" : "Show in its folder"}</Button>}</>}
    </footer>}
    {menu?.at === "since" && <Popover x={menu.x} y={menu.y} width={MENU_W} role="menu" label="Since when" onClose={closeMenu}>
      <MenuItem check={since.t === "look"} sub={rec && rec.at !== rec.first ? momentWords(rec.at, clock) : undefined} onClick={() => choose({ t: "look" })}>Since you last looked</MenuItem>
      <MenuItem check={since.t === "today"} onClick={() => choose({ t: "today" })}>Today</MenuItem>
      <MenuItem check={since.t === "week"} sub={`since ${shortDay(unitSpan("week", 0, clock).from ?? today, clock)}`} onClick={() => choose({ t: "week" })}>This week</MenuItem>
      <MenuItem check={since.t === "day"} icon={since.t === "day" ? undefined : "cal"} onClick={() => setMenu({ ...menu, at: "day" })}>Since a day…</MenuItem>
    </Popover>}
    {menu?.at === "day" && <Popover x={menu.x} y={menu.y} width={MENU_W} role="dialog" modal label="Since a day" onClose={closeMenu}><Day onDone={(date) => choose({ t: "day", date })} /></Popover>}
  </section>;
}
