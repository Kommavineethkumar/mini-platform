// Tidy a folder: every folder and every file is shown before anything moves, and any of them can be left out.
import type { ComponentChildren } from "preact";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Checkbox, EmptyPanel, Icon, IconButton, Segmented, Sheet, Spinner, useMakesRoom } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon } from "../core";
import { parentPath } from "../policy";
import { leaveWords } from "../tidy";
import type { LastTidy } from "./run";
import { existingFolders, fold, groupFiles, inUse, kindOf, looseFiles, monthOf, movesOf, moveWords, NAME_GROUP, planTidy, plural, type Entry, type PlannedGroup, type TidyWay } from "./plan";
import { useSwapped } from "../motion";
import "./tidy.css";

const WAYS: { value: TidyWay; label: string }[] = [{ value: "kind", label: "By kind" }, { value: "month", label: "By month" }, { value: "name", label: "By name" }];
/** Files listed under a folder before the rest wait behind one button. */
const SHOWN = 5;
const OTHER_WAY: Record<TidyWay, string> = { kind: "Try by month.", month: "Try by kind.", name: "Try by kind." };
/** What to say when no file goes in any group this way. */
const NO_GROUPS: Record<TidyWay, [title: string, body: string]> = {
  kind: ["Nothing to tidy by kind", "Files does not know the kind of these files, so they stay where they are. Try by month."],
  month: ["No dates to go by", "These files have no changed time. Try by kind."],
  name: ["No clear groups by name", `A group needs ${NAME_GROUP} or more files that start with the same words.`],
};
/** How it was done, for the offer to do it every week: `asPlanned` when a routine would do the same (nothing renamed or left out, no code project). */
export interface TidyHow { way: TidyWay; asPlanned: boolean }
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** A folder's files. The rest of them come in under the first few, and the folders below make room. */
function Files({ all, children }: { all: boolean; children: ComponentChildren }) {
  const list = useRef<HTMLUListElement>(null);
  useMakesRoom(list, all ? "all" : "", `:scope > :nth-child(n + ${SHOWN + 1})`);
  return <ul ref={list}>{children}</ul>;
}

/** "today", "yesterday" or "24 December". */
const whenWords = (at: number, now = Date.now()) => {
  const day = (time: number) => new Date(time).setHours(0, 0, 0, 0), days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `on ${new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "long" })}`;
};

export function TidySheet({ folder, last, onBack, onTidy, onClose }: {
  folder: string;
  /** The newest tidy of this folder that can still be taken back. */
  last: () => Promise<LastTidy | undefined>;
  /** Start putting it back. Answers why it could not start, in words, or nothing. */
  onBack: (tidy: LastTidy) => string | undefined;
  /** Start moving. Answers why it could not start, in words, or nothing. */
  onTidy: (moves: { path: string; to: string }[], how: TidyHow) => string | undefined;
  onClose: () => void;
}) {
  const [way, setWay] = useState<TidyWay>("kind");
  const [entries, setEntries] = useState<Entry[]>();
  const [inside, setInside] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [names, setNames] = useState<ReadonlyMap<string, string>>(new Map());
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [naming, setNaming] = useState<string>();
  const wrongId = useId();
  const [refused, setRefused] = useState("");
  /** Why this folder's files are left alone, and the tidy that can be taken back. */
  const [alone, setAlone] = useState<string>();
  const [before, setBefore] = useState<LastTidy>();
  const here = folder ? leaf(folder) : "Workspace";
  const ways = useRef<HTMLDivElement>(null);
  useSwapped(ways, way, ":not(.tidy-way)");

  // Read now rather than taken from the list on screen, so a clash with a hidden or new item is found too.
  useEffect(() => {
    let live = true;
    setFailed(""); setEntries(undefined); setInside(new Map());
    // With ".git" too, which says that this is a project.
    const over: string[] = [];
    for (let at = folder; at;) { at = parentPath(at); over.push(at); }
    Promise.all([
      api.list(folder, true, true),
      // A folder above that cannot be read says nothing about this one.
      Promise.all(over.map(async (path) => ({ path, names: (await api.list(path, true, true).catch(() => undefined))?.entries?.map((entry) => entry.name) ?? [] }))),
    ]).then(([reply, above]) => {
      if (!live) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setAlone(leaveWords(folder, reply.entries, above)); setEntries(reply.entries);
    }).catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [folder, attempt]);

  const lastOf = useRef(last);
  lastOf.current = last;
  useEffect(() => {
    let live = true;
    setBefore(undefined);
    lastOf.current().then((it) => { if (live) setBefore(it); }, () => { /* Without the list there is nothing to offer. */ });
    return () => { live = false; };
  }, [folder]);

  const home = folder && leaf(folder);
  const loose = useMemo(() => looseFiles(alone ? [] : entries ?? []), [entries, alone]);
  const groups = useMemo(() => groupFiles(loose, way, home), [loose, way, home]);
  // Folders that are there already are read before a file is promised a place in them.
  const standing = useMemo(() => existingFolders(groups, entries ?? [], names), [groups, entries, names]);
  const unread = standing.filter((path) => !inside.has(path)).join("\n");
  useEffect(() => {
    if (!unread) return;
    let live = true;
    (async () => {
      const read = new Map<string, readonly string[]>();
      for (const path of unread.split("\n")) {
        const reply = await api.list(path, true);
        if (!live) return;
        if (!Array.isArray(reply?.entries)) throw new Error(`Files could not read “${leaf(path)}”.`);
        read.set(path, reply.entries.map((entry) => entry.name));
      }
      setInside((all) => new Map([...all, ...read]));
    })().catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [unread]);

  const plan = useMemo(() => planTidy(groups, folder, entries ?? [], inside, { names, out }), [groups, folder, entries, inside, names, out]);
  const moves = useMemo(() => movesOf(plan), [plan]);
  const grouped = new Set(groups.flatMap((group) => group.files.map((file) => file.path)));
  const isHome = (file: Entry) => !!home && fold(way === "kind" ? kindOf(file.name) : way === "month" ? monthOf(file.mtime) : "") === fold(home);
  const staying = [
    ...loose.filter((file) => !grouped.has(file.path)).map((file) => ({ ...file, why: isHome(file) ? "In the right folder already" : "" })),
    ...(alone ? [] : entries ?? []).filter((file) => file.kind === "file" && !file.hidden && inUse(file.name)).map((file) => ({ ...file, why: "Still in use by another app" })),
  ];
  const settled = loose.length > 0 && loose.every(isHome), bare = !(entries ?? []).some((entry) => !entry.hidden);
  const wrong = plan.filter((group) => group.problem && group.files.some((file) => !file.out)).length;
  const ready = !failed && !unread && !!entries && moves.length > 0 && !wrong;
  const clashes = plan.reduce((n, group) => n + group.files.filter((file) => file.clash).length, 0);

  const leave = (paths: readonly string[], leaveOut: boolean) => setOut((before) => {
    const next = new Set(before);
    for (const path of paths) if (leaveOut) next.add(path); else next.delete(path);
    return next;
  });
  const toggleOpen = (id: string) => setOpen((before) => { const next = new Set(before); if (!next.delete(id)) next.add(id); return next; });
  const rename = (id: string, name: string) => setNames((before) => new Map(before).set(id, name));

  const section = (group: PlannedGroup) => {
    // A file that cannot go is listed first, so it is never behind the button.
    const files = [...group.files.filter((file) => file.clash), ...group.files.filter((file) => !file.clash)];
    const can = group.files.filter((file) => !file.clash), all = open.has(group.id), shown = all || files.length <= SHOWN + 1 ? files : files.slice(0, SHOWN);
    const title = group.name.trim() || "No name", taking = can.some((file) => !file.out);
    return <section key={group.id} class={`tidy-group${taking && can.length ? "" : " left"}`} aria-label={title}>
      <div class="tidy-head">
        <Checkbox checked={taking} disabled={!can.length} onChange={() => leave(can.map((file) => file.path), taking)} label={<span class="sr-only">Move files into {title}</span>} />
        <Icon name="folder" size={14} />
        {naming === group.id
          ? <input class="inp tidy-name" aria-label="Folder name" aria-invalid={!!group.problem} aria-describedby={group.problem ? wrongId : undefined} value={group.name} ref={(el) => { if (el && el.ownerDocument.activeElement !== el && !el.dataset.met) { el.dataset.met = "1"; el.focus(); el.select(); } }}
              onInput={(e) => rename(group.id, e.currentTarget.value)} onBlur={() => { if (!group.problem) setNaming(undefined); }}
              onKeyDown={(e) => {
                if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
                e.preventDefault(); e.stopPropagation();
                if (e.key === "Escape") setNames((before) => { const next = new Map(before); next.delete(group.id); return next; });
                if (e.key === "Escape" || !group.problem) { setNaming(undefined); e.currentTarget.closest("section")?.querySelector<HTMLElement>("input[type=checkbox]")?.focus(); }
              }} />
          : <><h3 title={title}>{title}</h3><IconButton icon="edit" size={14} label={`Rename the folder ${title}`} onClick={() => setNaming(group.id)} /></>}
        <span class="toolbar-grow" />
        <span class="tidy-count">{group.exists && !group.problem && <span class="tidy-exists">Existing folder</span>}{group.problem || group.moving === group.files.length ? plural(group.files.length, "file") : `${group.moving} of ${plural(group.files.length, "file")}`}</span>
      </div>
      {group.problem && <p id={naming === group.id ? wrongId : undefined} class="tidy-wrong" role="alert"><Icon name="warn" size={12} /> {group.problem}</p>}
      <Files all={all}>{shown.map((file) => <li key={file.path} class={file.clash || file.out ? "left" : undefined}>
        <Checkbox checked={!file.out && !file.clash} disabled={!!file.clash} onChange={(take) => leave([file.path], !take)}
          label={<span class="tidy-file"><Icon name={fileIcon({ kind: "file", name: file.name })} size={14} /><span class="tidy-file-name" title={file.name}>{file.name}</span>{file.clash && <span class="tidy-clash">{file.clash}</span>}</span>} />
      </li>)}</Files>
      {files.length > shown.length || all ? <button type="button" class="tidy-more" aria-expanded={all} onClick={() => toggleOpen(group.id)}>{all ? "Show fewer" : `Show ${files.length - shown.length} more`}</button> : null}
    </section>;
  };

  const say = wrong ? `${plural(wrong, "folder needs", "folders need")} another name first.`
    : moves.length ? `Nothing moves until you press Move. You can put it all back for 30 days.${clashes ? ` ${plural(clashes, "file stays", "files stay")}, because the name is taken there.` : ""}`
    : !groups.length ? "" : clashes && clashes === groups.reduce((n, group) => n + group.files.length, 0) ? "Every name is taken there, so nothing would move." : "Nothing is ticked, so nothing would move.";
  return <Sheet title={`Tidy ${here}`} sub="Puts the loose files in this folder into folders. Folders, links, hidden files and blocked files stay as they are." width={520} scrim onClose={onClose}
    footer={entries && !loose.length ? <Button onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => { if (ready) setRefused(onTidy(moves, { way, asPlanned: !names.size && !out.size }) ?? ""); }}>{moveWords(moves)}</Button></>}>
    {before && entries && <p class="tidy-before">Tidied {whenWords(before.at)}: {plural(before.count, "file")} moved. <Button size="sm" onClick={() => setRefused(onBack(before) ?? "")}>{before.count === 1 ? "Put it back" : "Put them back"}</Button></p>}
    {loose.length > 0 && <div ref={ways} class="tidy-way"><Segmented kind="choice" label="How to group the files" items={WAYS} value={way} onChange={(next) => { setWay(next); setNaming(undefined); }} /></div>}
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {/* Another way to group drew other folders, or none, and nothing said so. */}
    <span class="sr-only" role="status">{!entries ? "" : groups.length ? `${plural(groups.length, "folder")}. ${say}` : alone ? "This folder stays as it is" : loose.length && !settled ? NO_GROUPS[way][0] : ""}</span>
    {!entries && !failed && <p class="tidy-wait" role="status"><Spinner /> Reading {here}…</p>}
    {entries && <>
      {groups.length > 0 && <p class="tidy-say">{say}</p>}
      {alone ? <EmptyPanel size="compact" icon="folder" title="This folder stays as it is" body={alone} />
        : !loose.length ? <EmptyPanel size="compact" icon="folder" title={bare ? "This folder is empty" : "No loose files here"} body={bare ? "There is nothing to tidy." : "Everything here stays where it is."} />
        : !groups.length && <EmptyPanel size="compact" icon="folder" title={settled ? "These files are in the right folder" : NO_GROUPS[way][0]} body={settled ? OTHER_WAY[way] : NO_GROUPS[way][1]} />}
      {plan.map(section)}
      {staying.length > 0 && !settled && <details class="tidy-stay">
        <summary>{plural(staying.length, "file stays", "files stay")} where {staying.length === 1 ? "it is" : "they are"}</summary>
        <ul>{staying.map((file) => <li key={file.path}>{file.name}{file.why && <span> · {file.why}</span>}</li>)}</ul>
      </details>}
    </>}
  </Sheet>;
}
