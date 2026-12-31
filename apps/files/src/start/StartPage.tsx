// The start page (Labs): one line on how things stand, then the parts the person chose, each with the way to what it stands for. A kind
// of file opens as a page of its own here (KindPage.tsx). It only reads; what it changes is its own order and choices.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, IconButton, KindTile, LinkButton, Popover, Radio } from "@mini/kit";
import { api } from "../api";
import { relativeTime, type Checkpoint } from "../core";
import { checkpointNameShown } from "../checkpointName";
import { DRAFT_PREFIX, type KeptDraft } from "../draftKeep";
import type { Clock } from "../finder/dates";
import { KEPT_KEY, readKept, summaryOf, type Kept } from "../finder/kept";
import { kindOf, type Kind } from "../finder/model";
import { FINDER_KEY } from "../finder/useFinder";
import { daysTo, dueWords } from "../flags/day";
import { FLAGS_KEY, inTrash, MARK_PREFIX, nameOf, NAMES_KEY, readNames, type Mark, type Names } from "../flags/model";
import { MarkShape } from "../flags/MarkShape";
import { loadMarks } from "../flags/store";
import { useLabSwitch } from "../labSwitch";
import { clockNow, NEW_KEY } from "../newhere/useNewHere";
import { WORKSPACE } from "../policy";
import { splitName } from "../previews/pictures";
import { Bookmarks } from "./Bookmarks";
import type { Count } from "./count";
import { FirstScreen } from "./FirstScreen";
import { itemData, useHold } from "./Hold";
import { KindPage } from "./KindPage";
import { byDay, headline, totalWords, iconOf, KIND_TONE, leafOf, PARTS, placeWords, togglePart, type Fact, type PartId, type Pin, type Prefs, type TopEntry } from "./model";
import { Peek } from "./Peek";
import { Space } from "./Space";
import { CollectionsPart, RulesPart } from "./Together";
import type { StartActs } from "./useStart";
import "../flags/flags.css";

export interface PageHost {
  /** One kind of file, or all of them, in place of the page. */
  of?: Kind | "all";
  count: Count;
  prefs: Prefs;
  choose: (next: Prefs) => void;
  pins: readonly Pin[];
  order: (next: Pin[]) => void;
  unpin: (pin: Pin) => Promise<void>;
  narrow: boolean;
  workspace: string | undefined;
  acts: StartActs;
  /** What the workspace's top folder holds, once it is read. */
  listed: readonly TopEntry[] | undefined;
  open: (path: string, kind: "dir" | "file") => void;
  show: (of?: Kind | "all") => void;
  back: () => void;
  goTo: () => void;
}

/** The files opened last, as they are on disk now; one that is gone is left out. */
const CARRY = 12;
async function readRecent(): Promise<Fact[]> {
  const items = (await api.recent())?.items ?? [];
  const found = await Promise.all(items.slice(0, CARRY).map(async (item): Promise<Fact | undefined> => {
    const path = item.open?.params?.path ?? item.id;
    try { const at = await mini.fs.stat(`${WORKSPACE}/${path}`); return at.exists === false || at.kind === "dir" ? undefined : { path, size: at.size ?? 0, mtime: at.mtime ?? 0 }; } catch { return undefined; }
  }));
  return found.filter((f): f is Fact => !!f);
}
async function readDrafts(workspace: string | undefined): Promise<string[]> {
  const rows = mini.kv.getPrefix ? await mini.kv.getPrefix(DRAFT_PREFIX, 20, workspace) : [];
  return rows.flatMap(({ value }) => { const path = (value as Partial<KeptDraft> | null)?.path; return typeof path === "string" && path ? [path] : []; });
}
interface Held { recent?: Fact[]; drafts?: string[]; marks?: Mark[]; names?: Names; searches?: Kept[]; checkpoints?: Checkpoint[] }

/** What the page stands on, read again when something of it changed and when Files is looked at again. */
function useHeld(workspace: string | undefined, flags: boolean, finder: boolean, checkpoints: boolean): Held {
  const [held, setHeld] = useState<Held>({}), [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    const put = (next: Held) => { if (live && workspace === mini.context?.workspace) setHeld((h) => ({ ...h, ...next })); };
    readRecent().then((recent) => put({ recent }), () => put({ recent: [] }));
    readDrafts(workspace).then((drafts) => put({ drafts }), () => {});
    if (flags) Promise.all([loadMarks(mini.kv, workspace), mini.kv.get(NAMES_KEY, workspace)]).then(([marks, names]) => put({ marks: [...marks.values()].filter((m) => !inTrash(m.path)), names: readNames(names) }), () => {});
    else put({ marks: [] });
    if (finder) mini.kv.get(KEPT_KEY, workspace).then((kept) => put({ searches: readKept(kept) }), () => {}); else put({ searches: [] });
    if (checkpoints) api.checkpoints().then((r) => put({ checkpoints: (r?.checkpoints ?? []).slice(0, 5) }), () => {});
    return () => { live = false; };
  }, [workspace, flags, finder, checkpoints, turn]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => setTurn((n) => n + 1), 150); };
    const offs = [
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.on("storage.changed", (e) => { const key = (e as { key?: unknown } | null)?.key; if (typeof key === "string" && [MARK_PREFIX, NAMES_KEY, KEPT_KEY, DRAFT_PREFIX, "files:recent"].some((p) => key.startsWith(p))) soon(); }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, []);
  return held;
}

/** The state of the count, drawn again as it goes on. */
export function useCount(count: Count) {
  const [, again] = useState(0);
  useEffect(() => count.on(() => again((n) => n + 1)), [count]);
  return count.state;
}
/** The time in words is looked at again each minute. */
function useClock(): Clock {
  const [clock, setClock] = useState(clockNow);
  useEffect(() => mini.activeInterval?.(() => setClock(clockNow()), 60_000, { resume: "always" }), []);
  return clock;
}

export function Part({ id, title, note, action, children, wide }: { id: string; title: string; note?: ComponentChildren; action?: ComponentChildren; children: ComponentChildren; wide?: boolean }) {
  return <section class={`start-part${wide ? " wide" : ""}`} aria-labelledby={`start-${id}`} data-part={id}>
    <header><h2 id={`start-${id}`}>{title}</h2>{note}<span class="toolbar-grow" />{action}</header>{children}
  </section>;
}
/** A name whose end stays in sight when it is too long. */
export function Name({ path }: { path: string }) {
  const name = leafOf(path) || "Workspace", [head, tail] = splitName(name);
  // biome-ignore lint/a11y/useAriaPropsSupportedByRole: a label counts in the name of the button around it, and two parts would be read as two words
  return <bdi class="start-name" aria-label={tail ? name : undefined}><span>{head}</span>{tail && <span>{tail}</span>}</bdi>;
}
/** One line for a file or a folder: what it is, its name, and what is said about it. */
export function FileLine({ path, kind = "file", words, end, lead, onOpen, title, fact }: { path: string; fact?: Fact; kind?: "dir" | "file"; words?: ComponentChildren; end?: ComponentChildren; lead?: ComponentChildren; onOpen: () => void; title?: string }) {
  return <button type="button" class="start-line" title={title ?? path} {...itemData(path, kind, fact)} onClick={onOpen}>
    {lead ?? <KindTile icon={iconOf({ path, kind })} tone={kind === "dir" ? undefined : KIND_TONE[kindOf(leafOf(path))]} />}
    <span class="start-line-words"><Name path={path} /><span>{words ?? placeWords(path)}</span></span>
    {end && <span class="start-line-end">{end}</span>}
  </button>;
}

/** Which parts show, and what Files opens with. */
function Choices({ host, parts, at, onClose }: { host: PageHost; parts: readonly PartId[]; at: { x: number; y: number }; onClose: () => void }) {
  const { prefs, choose } = host;
  return <Popover x={at.x} y={at.y} width={300} role="dialog" modal label="Choose what shows" onClose={onClose}>
    <div class="start-choices">
      <fieldset><legend>Show on this page</legend>
        {PARTS.filter((p) => parts.includes(p.id)).map((p) => <Checkbox key={p.id} checked={!prefs.hidden.includes(p.id)} onChange={(on) => choose(togglePart(prefs, p.id, on))} label={p.label} sub={p.sub} />)}
      </fieldset>
      <fieldset><legend>When Files opens</legend>
        <Radio name="start-opens" checked={prefs.opens === "start"} onChange={() => choose({ ...prefs, opens: "start" })} label="Show the start page" />
        <Radio name="start-opens" checked={prefs.opens === "last"} onChange={() => choose({ ...prefs, opens: "last" })} label="Go back to where I left off" />
      </fieldset>
    </div>
  </Popover>;
}

export function StartPage({ host }: { host: PageHost }) {
  const { count, prefs, narrow, acts } = host;
  const flags = useLabSwitch(FLAGS_KEY), finder = useLabSwitch(FINDER_KEY), news = useLabSwitch(NEW_KEY);
  const shows = (id: PartId) => !prefs.hidden.includes(id);
  const held = useHeld(host.workspace, flags, finder, shows("checkpoints")), clock = useClock(), state = useCount(count), { counted } = state;
  const hold = useHold({ look: acts.look, open: host.open, show: acts.showIn, more: acts.more }), keys = { onKeyDown: hold.onKeyDown, onContextMenu: hold.onContextMenu };
  const [menu, setMenu] = useState<{ x: number; y: number }>(), heading = useRef<HTMLHeadingElement>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (document.hasFocus()) heading.current?.focus({ preventScroll: true }); if (box.current) box.current.scrollTop = 0; }, [host.of]);
  // Counting waits until the page has been drawn, and begins again when the top folder changes while it is on screen.
  useEffect(() => { const timer = setTimeout(() => void count.look(), 400); return () => clearTimeout(timer); }, [count]);
  const listed = useRef(host.listed);
  useEffect(() => { const had = listed.current; listed.current = host.listed; if (had && host.listed && had !== host.listed) count.note(); else if (host.listed) void count.top(host.listed); }, [host.listed]);

  const empty = !!host.listed && !host.listed.some((e) => !e.hidden);
  const days = useMemo(() => byDay((counted?.newest ?? []).slice(0, narrow ? 5 : 7), clock), [counted, clock, narrow]);
  const marks = useMemo(() => [...held.marks ?? []].sort((a, b) => (a.day ?? "9") < (b.day ?? "9") ? -1 : (a.day ?? "9") > (b.day ?? "9") ? 1 : b.at - a.at), [held.marks]);

  if (host.of) return <div ref={box} class="start mini-home" data-tone="blue" data-mini-region="start" data-mini-region-label="Start page" {...keys}><KindPage key={host.of} host={host} of={host.of} state={state} clock={clock} heading={heading} />{hold.layer}</div>;

  const parts = PARTS.map((p) => p.id).filter((id) => id === "searches" ? finder : id === "collections" ? acts.collections : id === "rules" ? acts.rules : true);
  const drafts = held.drafts ?? [], waiting = drafts.length + marks.length, MOST = 5;
  const openChoices = (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu(menu ? undefined : { x: Math.max(8, r.right - 300), y: r.bottom + 4 }); };
  const left = [
    shows("changes") && (days.length > 0 || state.counting || !counted) && <Part key="changes" id="changes" title="Changed lately" action={<span class="start-acts">{news && acts.fresh && <LinkButton onClick={acts.fresh}>What is new here</LinkButton>}{!!counted?.files && <LinkButton onClick={() => host.show("all")}>All files</LinkButton>}</span>}>
      {days.length ? <div class="start-card">{days.map((day) => <div key={day.key} class="start-day"><h3>{day.label}</h3>{day.files.map((f) => <FileLine key={f.path} path={f.path} fact={f} onOpen={() => host.open(f.path, "file")}
        end={<time dateTime={new Date(f.mtime).toISOString()}>{new Date(f.mtime).toLocaleTimeString(clock.locale, { hour: "numeric", minute: "2-digit" })}</time>} />)}</div>)}</div>
        : <div class="start-card start-quiet" role="status">{state.failed ? "Files could not look through this workspace." : "Looking for the newest files…"}</div>}
    </Part>,
  ].filter(Boolean);
  const right = [
    shows("waiting") && waiting > 0 && <Part key="waiting" id="waiting" title="Waiting for you" action={marks.length > 0 && acts.marked && <LinkButton onClick={acts.marked}>All marked</LinkButton>}>
      <div class="start-card">
        {drafts.slice(0, MOST).map((path) => <FileLine key={`d:${path}`} path={path} words="Has edits that are not saved" lead={<KindTile icon="edit" tone="orange" />} onOpen={() => host.open(path, "file")} />)}
        {marks.slice(0, Math.max(2, MOST - drafts.length)).map((m) => {
          const due = m.day ? dueWords(m.day, clock) : "", late = !!m.day && daysTo(m.day, clock.now) < 0;
          return <FileLine key={`m:${m.path}`} path={m.path} kind={m.kind} words={m.words ? `${nameOf(m.mark, held.names ?? {})}: ${m.words}` : nameOf(m.mark, held.names ?? {})}
            lead={<span class="start-mark"><MarkShape mark={m.mark} size={16} /></span>} end={due && <span class={late ? "late" : undefined}>{due}</span>} onOpen={() => host.open(m.path, m.kind)} />;
        })}
      </div>
    </Part>,
    shows("rules") && acts.rules && <RulesPart key="rules" of={acts.rules} clock={clock} />,
    shows("searches") && finder && !!held.searches?.length && acts.search && <Part key="searches" id="searches" title="Kept searches">
      <div class="start-card">{held.searches.slice(0, 5).map((k) => <button key={k.id} type="button" class="start-line" onClick={() => acts.search?.(k)}>
        <KindTile icon="search" tone="violet" /><span class="start-line-words"><bdi>{k.name}</bdi><span>{[summaryOf(k, clock), k.root ? `in ${leafOf(k.root)}` : ""].filter(Boolean).join(", ")}</span></span></button>)}</div>
    </Part>,
    shows("checkpoints") && !!held.checkpoints?.length && <Part key="checkpoints" id="checkpoints" title="Checkpoints">
      <div class="start-card">{held.checkpoints.map((c) => <FileLine key={c.id} path={c.path} words={checkpointNameShown(c.label)} end={relativeTime(c.createdAt, clock.now)} lead={<KindTile icon="history" tone="teal" />} onOpen={() => acts.checkpoint(c.path)} />)}</div>
    </Part>,
  ].filter(Boolean);
  // Whole rows of four; the page itself shows fewer beside each other where it is narrow (start.css).
  const recent = held.recent?.slice(0, held.recent.length >= 8 && !narrow ? 8 : 4);
  const carry = shows("recent") && (held.recent === undefined || held.recent.length > 0);
  const nothing = !carry && !left.length && !right.length && !shows("bookmarks") && !shows("space") && !(shows("collections") && acts.collections);

  return <div ref={box} class="start mini-home" data-tone="blue" data-mini-region="start" data-mini-region-label="Start page" {...keys}>
    <div class="start-in">
      <header class="start-top">
        <div><h1 ref={heading} tabIndex={-1} class="mini-home-figure">{empty ? "Nothing here yet" : headline(counted, clock)}</h1>
          <p>{empty ? "Make something new, or bring in files you have. You can also drop them anywhere on this page." : counted ? totalWords(counted) : state.counting ? "Looking through your workspace…" : "\u00a0"}</p></div>
        <span class="toolbar-grow" />
        {!empty && <Button icon="folder" haspopup="dialog" onClick={host.goTo}>Go to folder</Button>}
        {!empty && <IconButton icon="sliders" label="Choose what shows" haspopup="dialog" expanded={!!menu} onClick={openChoices} />}
      </header>
      {empty ? <FirstScreen acts={acts} /> : <>
        {carry && <Part id="recent" title="Carry on" wide>
          <ul class="start-recent" data-few={recent && recent.length < 8 ? "" : undefined}>{recent ? recent.map((f) => <li key={f.path}><button type="button" class="start-file" title={f.path} {...itemData(f.path, "file", f)} onClick={() => host.open(f.path, "file")}>
            <Peek file={f} />
            <span class="start-file-words"><Name path={f.path} /><span>{[relativeTime(f.mtime, clock.now), placeWords(f.path)].filter(Boolean).join(" · ")}</span></span>
          </button></li>) : [0, 1, 2, 3].map((i) => <li key={i} class="start-wait" aria-hidden="true" />)}</ul>
        </Part>}
        {shows("bookmarks") && <Bookmarks host={host} />}
        {shows("collections") && acts.collections && <CollectionsPart of={acts.collections} />}
        {(left.length > 0 || right.length > 0) && <div class={`start-two${left.length && right.length ? "" : " one"}`}>{left.length > 0 && <div>{left}</div>}{right.length > 0 && <div>{right}</div>}</div>}
        {shows("space") && <Space state={state} clock={clock} onKind={host.show} onAgain={() => void count.run()} onOverTime={acts.overTime} />}
        {nothing && <div class="start-card start-quiet"><p>Every part of this page is hidden.</p><Button size="sm" onClick={openChoices}>Choose what shows</Button></div>}
      </>}
    </div>
    {hold.layer}
    {menu && <Choices host={host} parts={parts} at={menu} onClose={() => setMenu(undefined)} />}
  </div>;
}
