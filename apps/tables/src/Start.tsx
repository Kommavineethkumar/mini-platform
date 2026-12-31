// The screen with no table open: the files opened here lately, the table files found in the workspace, and a way to open one from
// this computer. It says what to do when there is nothing to choose from.
import { ago, Button, Empty, Icon, LinkButton, platformKind, Skeleton, Spinner, useDelayed, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Place } from "./api";
import { FindFile } from "./FindFile";
import { useGoOn } from "./goOn";
import type { Recent } from "./keep";
import type { Made } from "./made";
import { basename, folderOf } from "./policy";
import { moveRows, useRowStops } from "@mini/kit/src/rowStops";
import { DeletedShared } from "@mini/past";
import type { ListedView, MadeKind } from "./appsModel";
import { type Listed, tableKey, takenWords } from "./teamTables";
import type { TeamTables } from "./useTeamTables";
import type { TeamViews } from "./useTeamViews";
import { findTables, type Found, type Walked } from "./walk";
import { count, isNoFolder } from "./words";

const FIRST = 8;
/** With more files than this, a box to narrow them down helps more than it takes room. */
const FILTER_FROM = 9;

type Look = { files: Found[]; part: boolean; state: "looking" | "done" | "no-folder" | "failed" };

export interface Tables { recent: Recent[] | null; setRecent: (f: (r: Recent[] | null) => Recent[] | null) => void; made: Made[]; setMade: (f: (m: Made[]) => Made[]) => void; look: Look }
/** The files opened here lately and those found in the workspace. `turn` changes when they are to be looked up again. */
export function useTables(place: Place, turn: number, taken: boolean): Tables {
  const [recent, setRecent] = useState<Recent[] | null>(null);
  const [made, setMade] = useState<Made[]>([]);
  const [look, setLook] = useState<Look>({ files: [], part: false, state: "looking" });
  useEffect(() => {
    let live = true;
    place.keep.recents().then((r) => { if (live) setRecent(r); }, () => { if (live) setRecent((r) => r ?? []); });
    place.keep.made().then((m) => { if (live) setMade(m); }, () => { /* the files are what matters here */ });
    if (taken) { setLook((l) => ({ ...l, state: "failed" })); return () => { live = false; }; }
    setLook((l) => (l.files.length ? l : { ...l, state: "looking" }));
    findTables((folder) => place.disk.list(folder), { stopped: () => !live }).then(
      (w: Walked) => { if (live) setLook({ ...w, state: "done" }); },
      (e: unknown) => { if (live) setLook({ files: [], part: false, state: isNoFolder(e) ? "no-folder" : "failed" }); },
    );
    return () => { live = false; };
  }, [place, turn, taken]);
  return { recent, setRecent, made, setMade, look };
}

/** The views over the apps the team made, and what those apps share here (AppsView.tsx). */
export interface Apps { views: TeamViews; kinds: readonly MadeKind[] | null | undefined; onView: (v: ListedView) => void; onMake: () => void }

/** `turn` changes when the person comes back, and the list is looked up again under what is on screen. */
export function Start({ place, turn, taken, onOpen, onPick, onNew, onPaste, onMade, first, onExample, team, onTeam, apps }: {
  place: Place; turn: number; taken: boolean; onOpen: (path: string) => void; onPick: () => void; onNew: () => void; onPaste: () => void; onMade: (m: Made) => void;
  /** How often Mini asked for the first step, and the example for someone with no table at hand. */
  first: number; onExample: () => void;
  /** The team's tables; undefined in a personal workspace. */
  team?: TeamTables; onTeam: (t: Listed) => void; apps?: Apps;
}) {
  const { recent, setRecent, made, setMade, look } = useTables(place, turn, taken);
  const [words, setWords] = useState("");
  const [all, setAll] = useState(false);
  const [back, setBack] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useKeepFocus(box);
  useRowStops(box);
  const goOn = useGoOn(box, ".files-open");

  const wanted = words.trim().toLowerCase();
  const fits = (path: string) => !wanted || path.toLowerCase().includes(wanted);
  const found = useMemo(() => new Map(look.files.map((f) => [f.path, f])), [look.files]);
  // A file that was opened here and is not found now is still offered: it may lie deeper than the walk went.
  const lately = (recent ?? []).filter((r) => fits(r.path));
  const known = new Set((recent ?? []).map((r) => r.path));
  const rest = look.files.filter((f) => !known.has(f.path) && fits(f.path));
  const latelyShown = wanted || all ? lately : lately.slice(0, 5), restShown = wanted || all ? rest : rest.slice(0, FIRST);
  const drafts = made.filter((m) => fits(m.name)), draftsShown = wanted || all ? drafts : drafts.slice(0, FIRST);
  // A few, the newest first; the box finds the others, as it does for files.
  const shared = (team?.tables ?? []).filter((t) => fits(t.name)), sharedShown = wanted || all ? shared : shared.slice(0, 5);
  const views = (apps?.views.views ?? []).filter((v) => fits(v.name)), viewsShown = wanted || all ? views : views.slice(0, 5);
  // One kind of record is seen in its own app. Two or more are worth a list.
  const mayMake = !!apps?.views.mayWrite && (apps.kinds?.length ?? 0) > 1;
  const total = (apps?.views.views?.length ?? 0) + (team?.tables?.length ?? 0) + made.length + known.size + look.files.filter((f) => !known.has(f.path)).length;
  const hidden = drafts.length - draftsShown.length + lately.length - latelyShown.length + rest.length - restShown.length + shared.length - sharedShown.length + views.length - viewsShown.length;
  const waiting = recent === null || (look.state === "looking" && !look.files.length);
  const slow = useDelayed(waiting);
  // A file taken out of "Opened lately" goes to the others of the workspace, and a deleted table fades where it stood. The box moves nothing.
  useListMotion(box, [...viewsShown.map((v) => `view:${v.id}`), ...sharedShown.map((t) => `team:${t.id}`), ...draftsShown.map((m) => `made:${m.key}`), ...latelyShown.map((r) => r.path), ...restShown.map((f) => f.path)], { view: wanted, ready: recent !== null && look.state !== "looking" });

  // With no table left to stand beside, the way back is only offered when there is something to bring back.
  const gone = team?.tables && team.mayWrite ? team.taken : null, bare = !!team?.tables && !team.tables.length, isThere = (key: string) => !!team?.tables?.some((t) => tableKey(t.id) === key);
  useEffect(() => { if (bare) void gone?.open(); }, [bare, gone]);
  const wayBack = gone && (!bare || (gone.state === "ready" && gone.deleted(isThere).length > 0)) ? <p class="start-note"><LinkButton size="inline" onClick={() => setBack(true)}>Recently deleted tables</LinkButton></p> : null;
  const deleted = back && gone && team && <DeletedShared past={gone} what="tables" place={team.place} there={isThere} describe={takenWords} mayForget={(key) => { const g = gone.deleted(isThere).find((x) => x.of === key); return !!g && team.mayTakeOff(g.value); }}
    sure="Delete it for good, with its rows? Nobody can bring it back then." onBack={(g) => team.bringBack(g.of, g.value)} onClose={() => setBack(false)} />;

  const none = !waiting && !total;
  useEffect(() => { if (first && none) box.current?.querySelector("button")?.focus({ preventScroll: true }); }, [first, none]);

  const forget = (path: string) => { setRecent((r) => r?.filter((x) => x.path !== path) ?? null); void place.keep.forget(path).catch(() => {}); };

  const drop = (m: Made) => {
    setMade((l) => l.filter((x) => x.key !== m.key));
    // Its saved views go with it, and come back with it (views/saved.ts).
    const owner = `new:${m.key}`, views = place.keep.views(owner).catch(() => null), went = views.then(() => place.keep.changeViews(owner, () => ({ views: [] }))).then(() => {}, () => {});
    void place.keep.dropMade(m.key).catch(() => {});
    place.undo(`Deleted ${m.name}`, () => { void went.then(() => views).then((l) => (l ? place.keep.changeViews(owner, () => l) : undefined)).catch(() => {}).then(() => place.keep.keepMade(m)).then(() => setMade((l) => [m, ...l.filter((x) => x.key !== m.key)])); });
  };

  if (none) {
    const say = look.state === "no-folder" || look.state === "failed" ? "Open a CSV or Excel file, or paste cells, and ask in plain words, like “total by month”."
      : "Open a CSV or Excel file, or paste cells, and ask in plain words, like “total by month”. Files in your workspace folder show up here.";
    return <div class="start start-none" ref={box}><Empty level={1} icon="grid" title="Ask a table a question" sub={say}
      action={<>
        <div class="start-ways"><Button kind="primary" onClick={onPick}>Open a file from this computer</Button><Button onClick={onPaste}>Paste cells</Button><Button onClick={onNew}>New table</Button></div>
        <p class="start-example">No table at hand? <LinkButton size="inline" onClick={onExample}>Try an example</LinkButton></p>
        {mayMake && <p class="start-example">Your team shares records in its own apps. <LinkButton size="inline" onClick={apps.onMake}>See them in one list</LinkButton></p>}
        {wayBack}
      </>} />{deleted}</div>;
  }
  // On Linux the window is not given a file that is dropped on it (App.tsx `mayBeUngiven`).
  const drops = platformKind() !== "linux";
  return (
    <div class="start" ref={box}>
      <header class="start-head">
        <div><h1>Open a table</h1><p>CSV and Excel files.{drops && " You can also drop one here."}</p></div>
        <div class="start-ways"><Button onClick={onNew} icon="plus">New table</Button><Button onClick={onPaste}>Paste cells</Button><Button onClick={onPick}>From this computer</Button></div>
      </header>
      {total >= FILTER_FROM && <FindFile words={words} onWords={setWords} list=".start" />}
      {apps && (viewsShown.length > 0 || (mayMake && !wanted)) && <section aria-label="From your team’s apps"><h2>From your team’s apps</h2><ul class="files" onKeyDown={moveRows}>
        {viewsShown.map((v) => <li key={v.id} data-flip-key={`view:${v.id}`}>
          <button type="button" class="files-open" data-col="open" onClick={() => apps.onView(v)}>
            <Icon name="layers" size={15} /><span class="files-name">{v.name}</span><span class="files-folder">{[...new Set(v.from.map((f) => f.appName))].join(", ")}</span><span class="files-time num">{ago(v.at)}</span>
          </button>
        </li>)}
        {mayMake && !wanted && <li><button type="button" class="files-open files-make" data-col="open" onClick={apps.onMake}><Icon name="plus" size={15} /><span>See several apps together…</span></button></li>}
      </ul></section>}
      {team && sharedShown.length > 0 && <section aria-label={`Shared with ${team.place}`}><h2>Shared with {team.place}</h2><ul class="files" onKeyDown={moveRows}>
        {sharedShown.map((t) => <li key={t.id} data-flip-key={`team:${t.id}`}>
          <button type="button" class="files-open" data-col="open" onClick={() => onTeam(t)}>
            <Icon name="users" size={15} /><span class="files-name">{t.name}</span><span class="files-folder">{t.by.id === team.me.id ? "Shared by you" : `From ${t.by.name || "a teammate"}`}</span><span class="files-time num">{ago(t.at)}</span>
          </button>
        </li>)}
      </ul></section>}
      {!wanted && wayBack}
      {deleted}
      {drafts.length > 0 && <section aria-label="Not saved yet"><h2>Not saved yet</h2><ul class="files" onKeyDown={moveRows}>
        {draftsShown.map((m) => <li key={m.key} data-flip-key={`made:${m.key}`}>
          <button type="button" class="files-open" data-col="open" onClick={() => onMade(m)}>
            <Icon name="grid" size={15} /><span class="files-name">{m.name}</span><span class="files-folder">{count(m.rows.filter((r) => r.some((c) => c.trim())).length, "row")}{m.source?.site ? `, from ${m.source.site}` : ""}</span><span class="files-time num">{ago(m.at)}</span>
          </button>
          <button type="button" class="files-x" data-col="x" aria-label={`Delete ${m.name}`} title="Delete this table" onClick={() => drop(m)}><Icon name="x" size={12} /></button>
        </li>)}
      </ul></section>}
      {latelyShown.length > 0 && <section aria-label="Opened lately"><h2>Opened lately</h2><ul class="files" onKeyDown={moveRows}>
        {latelyShown.map((r) => <Row key={r.path} path={r.path} note={r.unsaved ? `${count(r.unsaved, "change")} not saved` : ""} time={ago(r.at)} onOpen={onOpen} onForget={r.unsaved ? undefined : () => forget(r.path)} />)}
      </ul></section>}
      {(restShown.length > 0 || waiting) && <section aria-label="In this workspace"><h2>In this workspace{look.state === "looking" && slow && <Spinner size={10} label="Looking for tables" />}</h2>
        {restShown.length > 0 ? <ul class="files" onKeyDown={moveRows}>{restShown.map((f) => <Row key={f.path} path={f.path} note="" time={found.get(f.path)?.mtime ? ago(f.mtime) : ""} onOpen={onOpen} />)}</ul>
          : slow && <div class="files-wait" aria-hidden="true">{[0, 1, 2].map((i) => <Skeleton key={i} height={14} width={`${62 - i * 9}%`} />)}</div>}
      </section>}
      {wanted && !views.length && !shared.length && !drafts.length && !lately.length && !rest.length && !waiting && <p class="start-note" role="status">No file has “{words.trim()}” in its name.</p>}
      {hidden > 0 && <button type="button" class="start-more" onClick={() => { goOn(); setAll(true); }}>Show {hidden} more</button>}
      {look.part && (all || wanted) && <p class="start-note">Only part of the workspace was looked through. A file that is not listed can be opened from Files.</p>}
    </div>
  );
}

export function Row({ path, note, time, onOpen, onForget }: { path: string; note: string; time: string; onOpen: (path: string) => void; onForget?: () => void }) {
  const name = basename(path);
  return (
    <li data-flip-key={path}>
      <button type="button" class="files-open" data-col="open" onClick={() => onOpen(path)} title={path}>
        <Icon name="grid" size={14} />
        <span class="files-name">{name}</span>
        <span class="files-folder">{folderOf(path)}</span>
        {note && <span class="files-note">{note}</span>}
        <span class="files-time num">{time}</span>
      </button>
      {onForget && <button type="button" class="files-x" data-col="x" aria-label={`Remove ${name} from this list`} title="Remove from this list" onClick={onForget}><Icon name="x" size={12} /></button>}
    </li>
  );
}
