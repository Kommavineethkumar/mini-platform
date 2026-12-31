// Records of several apps the team made in Builder, in one list: how far each is, who has it and when it is due. A press on a name opens
// the record in its app; the other three are changed right here, in that app, for everyone who uses it. Nothing of a record is kept here.
import { Banner, Button, Chip as Toggle, Dialog, Icon, IconButton, MenuItem, MenuSep, Popover, Skeleton, useDelayed, useListMotion } from "@mini/kit";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Asked, AppsRow, Change } from "./AppsRow";
import { AppsViewSetup } from "./AppsViewSetup";
import type { AppsSource, Fields } from "./appsSource";
import { type By, groupsOf, isBy, itemKey, type ListedView, LOOK, type Look, type MadeKind, namesFor, plainName, rolesOf, type Row, shownRows, statusChoices, today, upper } from "./appsModel";
import { huesAmong } from "./hues";
import { useGoOn } from "./goOn";
import type { Store } from "./keep";
import { told, useOnShow } from "./told";
import { type Part, useAppsRecords } from "./useAppsRecords";
import type { TeamViews } from "./useTeamViews";
import { count } from "./words";
import "./appsView.css";

const BY: readonly { id: By; name: string }[] = [{ id: "status", name: "Status" }, { id: "who", name: "Person" }, { id: "date", name: "Date" }, { id: "app", name: "App" }];
/** So many rows of a group are drawn at first, and so many more for each press. */
const SOME = 60;
export const viewItem = (id: string): string => `apps:${id}`;
export const viewOfItem = (key: string): string | null => (key.startsWith("apps:") ? key.slice(5) : null);

/** How this person looks at the view, on this device. */
function useLook(id: string, keep: Store): [Look, (to: Partial<Look>) => void] {
  const [look, setLook] = useState<Look>(LOOK), key = `tables:apps:${id}`, touched = useRef(false);
  useEffect(() => { let live = true; touched.current = false; setLook(LOOK); keep.get(key).then((v) => { const o = (v && typeof v === "object" ? v : {}) as Partial<Look>; if (live && !touched.current) setLook({ ...LOOK, by: isBy(o.by) ? o.by : LOOK.by, mine: o.mine === true, done: o.done === true }); }, () => { /* as new */ }); return () => { live = false; }; }, [key, keep]);
  return [look, (to) => { touched.current = true; const next = { ...look, ...to }; setLook(next); if (!("words" in to)) void keep.set(key, { by: next.by, mine: next.mine, done: next.done }).catch(() => { /* only a look */ }); }];
}
/** Today, also when the page stays open over midnight. */
function useToday(): string {
  const [day, setDay] = useState(() => today(new Date()));
  useEffect(() => { const t = setInterval(() => setDay(today(new Date())), 60_000); return () => clearInterval(t); }, []);
  return day;
}

export interface AppsViewProps {
  views: TeamViews; view: ListedView; source: AppsSource; kinds: readonly MadeKind[] | null | undefined; keep: Store;
  onHome: () => void; onTakeOff: (v: ListedView) => void; onAgain: () => void; say: { undo: (text: string, act: () => void) => void; error: (text: string) => void };
}
export function AppsView({ views, view, source, kinds, keep, onHome, onTakeOff, onAgain, say }: AppsViewProps) {
  useOnShow(viewItem(view.id), view.name);
  const { parts, rows, people, loading, change, mayChange } = useAppsRecords(source, view, kinds);
  const [look, setLook] = useLook(view.id, keep), day = useToday(), me = views.me.name;
  const [finding, setFinding] = useState(false), [menu, setMenu] = useState<{ what: "by" | "more"; x: number; y: number }>(), [setup, setSetup] = useState(false), [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState<Asked | null>(null), [more, setMore] = useState<Record<string, number>>({});
  const box = useRef<HTMLElement>(null), find = useRef<HTMLInputElement>(null), back = useRef<{ key: string; role: string; /** Which row of the list it was. */ at: number } | null>(null);
  useRowStops(box);
  const goOn = useGoOn(box, ".ap-open"), lines = () => [...(box.current?.querySelectorAll<HTMLElement>("li[data-flip-key]") ?? [])];

  const shown = useMemo(() => shownRows(rows, look, me), [rows, look, me]), groups = useMemo(() => groupsOf(shown, look.by, day), [shown, look.by, day]);
  // From what the apps offer, not from what is there now: a status keeps its colour when a record moves on.
  const offered = parts.map((p) => (p.kind ? statusChoices(rolesOf(p.from, p.kind).status, "").map((c) => c.label.toLowerCase()).join("\n") : "")).join("\n");
  const hue = useMemo(() => huesAmong([...new Set(offered.split("\n").filter(Boolean))]), [offered]);
  const names = useMemo(() => namesFor(people, rows), [people, rows]);
  const drawn = groups.map((g) => ({ ...g, some: g.rows.slice(0, more[`${look.by}:${g.key}`] ?? SOME) }));
  useListMotion(box, drawn.flatMap((g) => g.some.map((r) => r.key)), { view: `${look.by}${look.mine}${look.done}${look.words}`, ready: !loading });

  const startFind = () => { setFinding(true); requestAnimationFrame(() => { find.current?.focus(); find.current?.select(); }); };
  const endFind = () => { setFinding(false); setLook({ words: "" }); };
  const now = useRef(startFind); now.current = startFind;
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (!e.defaultPrevented && !e.isComposing && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f" && !document.querySelector('[aria-modal="true"]')) { e.preventDefault(); now.current(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // A record that was changed goes to another group, or out of the list. The keyboard goes with it, or to the row that stands in its
  // place. Not from another part of Mini, or from another row: a teammate's change draws the list again whenever it comes.
  useEffect(() => {
    const at = back.current, el = document.activeElement;
    if (!at) return;
    if (!document.hasFocus()) { back.current = null; return; }
    if (el && el !== document.body) { if ((el.closest<HTMLElement>("li[data-flip-key]")?.dataset.flipKey ?? at.key) !== at.key) back.current = null; return; }
    const all = lines(), there = all.find((li) => li.dataset.flipKey === at.key), row = there ?? all[Math.min(at.at, all.length - 1)];
    if (!there) back.current = null;
    (row?.querySelector<HTMLElement>(`[data-col="${at.role}"]`) ?? row?.querySelector<HTMLElement>("[data-col]"))?.focus({ preventScroll: !there });
  }, [drawn]);

  const open = (r: Row) => {
    const { workspace } = mini.context;
    // The records are the workspace's, also when a project is in front.
    if (!mini.shared.openItem({ app: r.kind.app, key: itemKey(r), ...(workspace ? { context: { workspace } } : {}) })) say.error(`Mini could not open “${r.title}”. Open ${r.kind.appName} and look for it there.`);
  };
  const set = async (r: Row, fields: Fields, words: string, undoing = false) => {
    const role = asked?.role ?? "open", was = Object.fromEntries(Object.keys(fields).map((f) => [f, r.fields[f] ?? ""]));
    back.current = { key: r.key, role, at: Math.max(0, lines().findIndex((li) => li.dataset.flipKey === r.key)) };
    const answer = await change(r, fields);
    if (!answer.ok) { say.error(answer.says); return; }
    if (!undoing) say.undo(words, () => { void set({ ...r, fields: { ...r.fields, ...fields } }, was, "", true); });
  };
  const at = (e: MouseEvent, width: number) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), y: r.bottom + 4 }; };
  const pick = (go: () => void) => () => { setMenu(undefined); go(); };
  const mineCount = rows.filter((r) => !r.status.done && plainName(r.who) === plainName(me)).length, hasWho = parts.some((p) => p.kind) && rows.some((r) => r.roles.who), finished = rows.filter((r) => r.status.done).length;

  return <>
    <div class="tbar" role="toolbar" aria-label={`View ${view.name}`}>
      <IconButton icon="left" label="All tables" shortcut="Mod+O" onClick={onHome} />
      <span class="team-name"><b title={view.name}>{view.name}</b><span class="team-place"><Icon name="users" size={12} />{views.place}</span></span>
      <span class="grow" />
      {rows.length > 0 && <>
        {(hasWho || look.mine) && <Toggle pressed={look.mine} count={mineCount || undefined} label={`Only what is with me${mineCount ? `, ${mineCount}` : ""}`} title="Only what is with you" onClick={() => setLook({ mine: !look.mine })}>Mine</Toggle>}
        <Button size="sm" kind="ghost" icon="layers" haspopup="menu" expanded={menu?.what === "by"} label={`In groups by ${BY.find((b) => b.id === look.by)?.name.toLowerCase()}`} onClick={(e) => setMenu(menu ? undefined : { what: "by", ...at(e, 180) })}>{BY.find((b) => b.id === look.by)?.name}</Button>
        <div class="find" data-open={finding || look.words ? "" : undefined}>
          <Icon name="search" size={14} />
          <input ref={find} class="inp" type="text" value={look.words} placeholder="Find" aria-label="Find in this view" autoComplete="off" spellcheck={false}
            onInput={(e) => setLook({ words: e.currentTarget.value.slice(0, 200) })}
            onKeyDown={(e) => {
              if (e.isComposing) return;
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (look.words) setLook({ words: "" }); else setFinding(false); }
              else if (e.key === "ArrowDown") { e.preventDefault(); box.current?.querySelector<HTMLElement>("[data-col]")?.focus(); }
            }} />
          {look.words && <button type="button" class="find-x" aria-label="Clear the words" title="Clear the words" onClick={() => { setLook({ words: "" }); find.current?.focus(); }}><Icon name="x" size={12} /></button>}
        </div>
        <span class="find-open"><IconButton icon="search" label="Find" shortcut="Mod+F" pressed={finding || !!look.words} onClick={() => (finding || look.words ? endFind() : startFind())} /></span>
      </>}
      <IconButton icon="more" label="More" haspopup="menu" expanded={menu?.what === "more"} onClick={(e) => setMenu(menu ? undefined : { what: "more", ...at(e, 232) })} />
      {menu?.what === "by" && <Popover x={menu.x} y={menu.y} width={180} label="In groups by" onClose={() => setMenu(undefined)}>{BY.map((b) => <MenuItem key={b.id} check={look.by === b.id} onClick={pick(() => setLook({ by: b.id }))}>{b.name}</MenuItem>)}</Popover>}
      {menu?.what === "more" && <Popover x={menu.x} y={menu.y} width={232} label="More" onClose={() => setMenu(undefined)}>
        <MenuItem check={look.done} onClick={pick(() => setLook({ done: !look.done }))}>Show finished ones</MenuItem>
        {views.mayWrite && kinds && <MenuItem icon="edit" onClick={pick(() => setSetup(true))}>Change this view…</MenuItem>}
        {views.mayWrite && views.mayTakeOff(view) && <><MenuSep /><MenuItem icon="trash" onClick={pick(() => setAsking(true))}>Take it off…</MenuItem></>}
      </Popover>}
    </div>
    <div class="line"><Line parts={parts} readOnly={rows.length > 0 && !parts.some((p) => p.read.mayWrite)} onAgain={onAgain} /></div>
    <main class="work ap" aria-label={view.name} ref={box}>
      {rows.length === 0 ? <None {...{ parts, loading }} onOpen={(app) => mini.ui.openView({ app, view: "main" })} />
        : !shown.length ? <div class="center" role="status"><Icon name={look.words ? "search" : "check"} size={22} />
          <p>{look.words.trim() ? `Nothing here has “${look.words.trim()}”.` : look.mine ? "Nothing here is with you." : "Everything here is finished."}</p>
          <Button onClick={() => { setFinding(false); setLook(look.words.trim() ? { words: "" } : look.mine ? { mine: false } : { done: true }); }}>{look.words.trim() || look.mine ? "Show all of them" : "Show finished ones"}</Button></div>
          : <div class="ap-list">{drawn.map((g) => <section key={g.key || "none"} aria-label={`${g.name}, ${g.rows.length}`}>
            <h2 class="ap-head" data-late={g.late ? "" : undefined}>{g.name}<span class="num">{g.rows.length}</span></h2>
            <ul class="ap-rows" onKeyDown={moveRows}>{g.some.map((r) => <AppsRow key={r.key} row={r} day={day} hue={hue} mayChange={mayChange(r)} asked={asked?.row.key === r.key ? asked.role : undefined} onOpen={() => open(r)} onAsk={setAsked} />)}</ul>
            {g.some.length < g.rows.length && <button type="button" class="start-more" onClick={() => { goOn(); setMore((m) => ({ ...m, [`${look.by}:${g.key}`]: g.some.length + 200 })); }}>Show {Math.min(200, g.rows.length - g.some.length)} more</button>}
          </section>)}
          {!look.done && !look.words && finished > 0 && !look.mine && <button type="button" class="start-more" onClick={() => { goOn(); setLook({ done: true }); }}>Show {finished} finished</button>}</div>}
    </main>
    {rows.length > 0 && <span class="sr-only" role="status">{count(shown.length, "record")}</span>}
    {asked && <Change asked={asked} day={day} names={names} me={me} onSet={(fields, words) => void set(asked.row, fields, words)} onClose={() => setAsked(null)} />}
    {setup && kinds && <AppsViewSetup views={views} view={view} kinds={kinds} onClose={() => setSetup(false)} onDone={(v) => told("changed what it shows", { key: viewItem(v.id), title: v.name })} />}
    {asking && <Dialog alert title={`Take “${view.name}” off?`} sub={`It goes away for everyone in ${views.place}. The records stay in their apps.`} width={400} onClose={() => setAsking(false)}
      footer={<><Button onClick={() => setAsking(false)}>Keep it</Button><Button kind="danger" onClick={() => { setAsking(false); onTakeOff(view); }}>Take it off</Button></>} />}
  </>;
}

const listed = (some: readonly string[]): string => (some.length < 2 ? some[0] ?? "" : `${some.slice(0, -1).join(", ")} and ${some.at(-1)}`);
/** One line at a time: what holds for all of it first, then what is missing in it. */
function Line({ parts, readOnly, onAgain }: { parts: readonly Part[]; readOnly: boolean; onAgain: () => void }) {
  const of = (state: Part["read"]["state"]) => parts.filter((p) => p.read.state === state), names = (some: readonly Part[]) => listed([...new Set(some.map((p) => `${p.from.many} from ${p.from.appName}`))]);
  if (of("offline").length) return <Banner layout="bleed" tone="info" role="status" icon="cloudoff">Offline. These are the records as you last saw them.</Banner>;
  const failed = of("failed"), unshared = of("unshared"), none = of("none");
  if (failed.length) return <Banner layout="bleed" tone="warn" action={<Button size="sm" onClick={onAgain}>Try again</Button>}>{upper(names(failed))} could not be read just now.</Banner>;
  if (unshared.length || none.length) {
    const some = unshared.length ? unshared : none;
    return <Banner layout="bleed" tone="info" role="note">{upper(names(some))} {unshared.length ? "are not shared with you at the moment." : `can’t be shown here: ${new Set(some.map((p) => p.from.app)).size > 1 ? "those apps are" : "that app is"} not in your Mini, or ${new Set(some.map((p) => p.from.app)).size > 1 ? "were" : "was"} not opened here yet.`}</Banner>;
  }
  return readOnly ? <Banner layout="bleed" tone="info" role="note" icon="eye">You can look at these records but not change them.</Banner> : null;
}

/** No record at all: they are on their way, none was added yet, or none can be read. */
function None({ parts, loading, onOpen }: { parts: readonly Part[]; loading: boolean; onOpen: (app: string) => void }) {
  const slow = useDelayed(loading, 250);
  if (loading) return slow ? <div class="ap-wait" role="status" aria-label="Opening the records…">{[62, 48, 70, 54, 40].map((w) => <Skeleton key={w} height={14} width={`${w}%`} />)}</div> : null;
  const apps = [...new Map(parts.filter((p) => p.kind && (p.read.state === "ready" || p.read.state === "offline")).map((p) => [p.from.app, p.kind?.appName ?? ""])).entries()];
  return <div class="center" role="status"><Icon name="layers" size={22} />
    <p>{apps.length ? `Nothing here yet. What anyone adds in ${listed(apps.map(([, name]) => name))} shows up here.` : "None of these records can be shown here right now."}</p>
    {apps.length > 0 && <div class="center-ways">{apps.slice(0, 3).map(([app, name]) => <Button key={app} onClick={() => onOpen(app)}>Open {name}</Button>)}</div>}</div>;
}
