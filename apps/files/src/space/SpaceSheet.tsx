// What takes up space (Labs): the folder on screen as bars you go into, its biggest files, and files kept more than once.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Banner, Button, Icon, IconButton, Sheet, Spinner, useListMotion, Waiting } from "@mini/kit";
import { api, explain } from "../api";
import { MoreMenu } from "../MoreMenu";
import { fileIcon, formatBytes } from "../core";
import { parentPath, WORKSPACE } from "../policy";
import { biggestOf, endedWords, leftOutWords, nameOf, partsOf, plural, sameWithout, shareWords, sizeWords, totalWords, trailTo, without, type Part } from "./tally";
import { findSame, SAME_LIMITS, walk, type Same, type Walked } from "./walk";
import { noteDay, withoutParts } from "../overtime/keep";
import "./space.css";

const ROWS = 10, BIGGEST = 5, SETS = 5;
const placeName = (path: string) => path ? nameOf(path) : "Workspace";
const whereWords = (path: string) => parentPath(path) || "Workspace";

export interface SpaceHost {
  /** Show it in Files: a folder opens, a file opens in its folder. */
  open: (path: string, kind: "dir" | "file") => void;
  /** Move to Trash as Files does for one item, asking about unsaved edits first. `done` gets what puts it back. */
  trash: (path: string, done: (trashId: string) => void, failed: (words: string) => void) => void;
  /** Put it back from Trash. */
  restore: (trashId: string, path: string, done: (now: string) => void, failed: (words: string) => void) => void;
  busy: boolean;
  /** Go through every copy at once (Labs: Clear out copies). */
  copies?: (folder: string) => void;
  /** How the whole workspace changed (Labs: overtime/). */
  overTime?: () => void;
}

export function SpaceSheet({ folder, host, onClose }: { folder: string; host: SpaceHost; onClose: () => void }) {
  // What was found, and what has gone to Trash since: the rows are the first without the second, so an Undo is exact.
  const [found, setFound] = useState<Walked>();
  const [twice, setTwice] = useState<Same>();
  const [gone, setGone] = useState<readonly string[]>([]);
  const [seen, setSeen] = useState(0);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [at, setAt] = useState(folder);
  const [all, setAll] = useState(false);
  const [allSets, setAllSets] = useState(false);
  const [trashed, setTrashed] = useState<{ id: string; path: string }>();
  const [wrong, setWrong] = useState("");
  const [said, setSaid] = useState("");
  const stop = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    let live = true;
    stop.current = false;
    setFound(undefined); setTwice(undefined); setGone([]); setSeen(0); setFailed("");
    const workspace = mini.context?.workspace;
    (async () => {
      const all = await walk(folder, { list: (path) => api.list(path, true), stopped: () => !live || stop.current, progress: (n) => { if (live) setSeen(n); } });
      if (!live) return;
      setFound(all);
      if (!folder && all.ended === "all") void noteDay(workspace, withoutParts(all.files, all.folders), Date.now(), all.failed > 0);
      const copies = await findSame(all.files, { read: (path) => mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64" }), stopped: () => !live });
      if (live) setTwice(copies);
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [folder, attempt]);

  const go = (path: string) => { moved.current = true; setAt(path); setAll(false); };
  // The pressed bar goes away with its folder, so focus goes to the name of the folder now shown.
  useLayoutEffect(() => { if (moved.current) { moved.current = false; heading.current?.focus({ preventScroll: true }); heading.current?.scrollIntoView?.({ block: "nearest" }); } }, [at]);

  const walked = useMemo(() => found && gone.reduce(without, found), [found, gone]);
  const same = useMemo(() => twice && gone.reduce(sameWithout, twice), [twice, gone]);
  const parts = useMemo(() => walked ? partsOf(walked, at) : [], [walked, at]);
  const biggest = useMemo(() => walked ? biggestOf(walked, at, BIGGEST) : [], [walked, at]);
  const whole = parts.reduce((n, part) => n + part.size, 0), top = parts[0]?.size ?? 0;
  const shown = all ? parts : parts.slice(0, ROWS);
  // Inside a folder: only what has a copy in it, though the other copies may be elsewhere.
  const setsHere = useMemo(() => same ? same.sets.filter((set) => set.paths.some((path) => !at || path.startsWith(`${at}/`))) : [], [same, at]);
  const sets = allSets ? setsHere : setsHere.slice(0, SETS);
  // A folder with no folders in it has just listed its biggest files.
  const deeper = parts.some((part) => part.kind === "dir");

  // An item moved to Trash leaves its lists, an Undo brings it back, and what is under it follows. Another folder is another page.
  const inside = useRef<HTMLUListElement>(null), big = useRef<HTMLUListElement>(null), copies = useRef<HTMLElement>(null);
  useListMotion(inside, shown.map((part) => part.path), { view: at });
  useListMotion(big, biggest.map((file) => file.path), { view: at });
  useListMotion(copies, sets.flatMap((set) => set.paths), { view: at });

  const trash = (path: string) => {
    setWrong("");
    host.trash(path, (id) => {
      setTrashed({ id, path });
      setGone((paths) => [...paths, path]);
      setSaid(`Moved ${nameOf(path)} to Trash.`);
    }, setWrong);
  };
  const undo = () => {
    const last = trashed;
    if (!last) return;
    setWrong("");
    host.restore(last.id, last.path, (now) => {
      setTrashed(undefined);
      setSaid(now === last.path ? `Put back ${nameOf(now)}.` : `Put back as ${nameOf(now)}, because the name is in use now.`);
      if (now === last.path) setGone((paths) => paths.filter((path) => path !== last.path));
      else setAttempt((n) => n + 1);
    }, setWrong);
  };
  const rowMenu = (path: string, kind: "dir" | "file") => <MoreMenu label={`More for ${nameOf(path)}`} menuLabel={nameOf(path)} width={200} groups={[[
    { key: "open", label: kind === "dir" ? "Open folder in Files" : "Open in Files", icon: kind === "dir" ? "folder" : "file", onSelect: () => host.open(path, kind) },
    { key: "trash", label: "Move to Trash", icon: "trash", disabled: host.busy, onSelect: () => trash(path) },
  ]]} />;
  const bar = (part: Part) => {
    const share = shareWords(part.size, whole);
    return <li key={part.path} data-flip-key={part.path} class="space-row">
      <button type="button" class="space-main" title={part.path} aria-label={`${part.kind === "dir" ? "Go into" : "Open"} ${part.name}, ${sizeWords(part)}${share ? `, ${share} of ${placeName(at)}` : ""}`}
        onClick={() => { if (part.kind === "dir") go(part.path); else host.open(part.path, "file"); }}>
        <Icon name={fileIcon(part)} size={14} />
        <span class="space-name">{part.name}</span>
        {part.kind === "dir" && <span class="space-files">{plural(part.files, "file")}</span>}
        <span class="space-size">{sizeWords(part)}</span>
        <span class="space-track" aria-hidden="true">{part.size > 0 && <i class={part.kind} style={{ "--share": part.size / top }} />}</span>
      </button>
      {rowMenu(part.path, part.kind)}
    </li>;
  };

  const trail = trailTo(folder, at);
  const ended = walked ? endedWords(walked) : "", leftOut = walked && at === folder ? leftOutWords(walked) : "";
  return <Sheet title="What takes up space" width={560} onClose={onClose} scrim footer={trashed && <div class="space-undo"><Icon name="trash" size={14} /><span>Moved {nameOf(trashed.path)} to Trash.</span>
    <Button size="sm" disabled={host.busy} onClick={undo}>Undo</Button><IconButton icon="x" label="Dismiss" onClick={() => setTrashed(undefined)} /></div>}>
    <span class="sr-only" role="status">{said || (walked ? `${totalWords(parts)} in ${placeName(at)}` : "")}</span>
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {!walked && !failed && <Waiting class="space-wait">
      <Spinner /><p>Looking through {placeName(folder)}…{seen > 0 && <span class="muted"> {plural(seen, "item")} so far</span>}</p>
      <Button size="sm" onClick={() => { stop.current = true; }}>Stop and show what was found</Button>
    </Waiting>}
    {wrong && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setWrong("")}>{wrong}</Banner>}
    {walked && <>
      <section aria-label={`What is in ${placeName(at)}`}>
        {trail.length > 1 && <nav class="space-trail" aria-label="Path"><IconButton icon="left" label={`Back to ${placeName(parentPath(at))}`} onClick={() => go(parentPath(at))} />
          {trail.slice(0, -1).map((path) => <Fragment key={path}><button type="button" onClick={() => go(path)}>{placeName(path)}</button><span aria-hidden="true">/</span></Fragment>)}</nav>}
        <h3 ref={heading} tabIndex={-1} class="space-h">{placeName(at)}<span>{totalWords(parts)}</span></h3>
        {host.overTime && at === folder && <Button size="sm" icon="history" class="space-over" onClick={host.overTime}>How the workspace changed over time</Button>}
        {ended && <p class="space-note warn"><Icon name="warn" size={13} /> {ended}</p>}
        {parts.length ? <ul ref={inside} class="space-list">{shown.map(bar)}</ul> : <p class="space-note">{walked.unread.includes(at) ? "This folder was not looked into." : "Nothing to show in this folder."}</p>}
        {parts.length > ROWS && <Button size="sm" expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${parts.length - ROWS} more`}</Button>}
        {leftOut && <p class="space-note">{leftOut}</p>}
      </section>
      {deeper && biggest.length > 0 && <section aria-label="Biggest files">
        <h3 class="space-h">Biggest files</h3>
        <ul ref={big} class="space-list">{biggest.map((file) => <li key={file.path} data-flip-key={file.path} class="space-row">
          <button type="button" class="space-main two" title={file.path} onClick={() => host.open(file.path, "file")}>
            <Icon name={fileIcon({ kind: "file", name: nameOf(file.path) })} size={14} /><span class="space-name">{nameOf(file.path)}</span><span class="space-size">{formatBytes(file.size)}</span>
            <span class="space-where">{whereWords(file.path)}</span>
          </button>{rowMenu(file.path, "file")}
        </li>)}</ul>
      </section>}
      <section ref={copies} aria-label="The same file more than once">
        <h3 class="space-h">The same file more than once{host.copies && setsHere.length > 0 && <Button size="sm" disabled={host.busy} onClick={() => host.copies?.(at)}>Clear out copies…</Button>}</h3>
        {!same && <p class="space-note" role="status"><Spinner /> Comparing files of the same size…</p>}
        {same && !setsHere.length && <p class="space-note">No copies found. Files under 1 KB are not compared.</p>}
        {sets.map((set) => <div key={set.paths.join("\n")} class="space-same">
          <p><strong>{nameOf(set.paths[0] ?? "")}</strong><span>{plural(set.paths.length, "copy", "copies")}, {formatBytes(set.size)} each</span></p>
          <ul class="space-list">{set.paths.map((path) => <li key={path} data-flip-key={path} class="space-row">
            <button type="button" class="space-main" title={path} onClick={() => host.open(path, "file")}><Icon name={fileIcon({ kind: "file", name: nameOf(path) })} size={14} /><span class="space-name path">{path}</span></button>
            {rowMenu(path, "file")}
          </li>)}</ul>
        </div>)}
        {setsHere.length > SETS && <Button size="sm" expanded={allSets} onClick={() => setAllSets((v) => !v)}>{allSets ? "Show fewer" : `Show ${setsHere.length - SETS} more`}</Button>}
        {same && same.notCompared > 0 && <p class="space-note">{plural(same.notCompared, "file")} of equal size {same.notCompared === 1 ? "was" : "were"} not compared. Files over {formatBytes(SAME_LIMITS.file)} are too big to read here.</p>}
      </section>
    </>}
  </Sheet>;
}
