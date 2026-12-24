// Tidy a folder (Labs): every folder and every file is shown before anything moves, and any of them can be left out.
import { useEffect, useMemo, useState } from "preact/hooks";
import { Banner, Button, Checkbox, EmptyPanel, Icon, IconButton, Segmented, Sheet, Spinner } from "@mini/kit";
import { api, explain } from "../api";
import { fileIcon } from "../core";
import { existingFolders, groupFiles, looksLikeCode, looseFiles, movesOf, moveWords, NAME_GROUP, planTidy, plural, type Entry, type PlannedGroup, type TidyWay } from "./plan";
import "./tidy.css";

const WAYS: { value: TidyWay; label: string }[] = [{ value: "kind", label: "By kind" }, { value: "month", label: "By month" }, { value: "name", label: "By name" }];
/** Files listed under a folder before the rest wait behind one button. */
const SHOWN = 5;
/** What to say when no file goes in any group this way. */
const NO_GROUPS: Record<TidyWay, [title: string, body: string]> = {
  kind: ["Nothing to tidy by kind", "Files does not know the kind of these files, so they stay where they are. Try by month."],
  month: ["No dates to go by", "These files have no changed time. Try by kind."],
  name: ["No clear groups by name", `A group needs ${NAME_GROUP} or more files that start with the same words.`],
};
/** How it was done, for the offer to do it every week: `asPlanned` when a routine would do the same (nothing renamed or left out, no code project). */
export interface TidyHow { way: TidyWay; asPlanned: boolean }
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export function TidySheet({ folder, onTidy, onClose }: {
  folder: string;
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
  const [refused, setRefused] = useState("");
  const here = folder ? leaf(folder) : "Workspace";

  // Read now rather than taken from the list on screen, so a clash with a hidden or new item is found too.
  useEffect(() => {
    let live = true;
    setFailed(""); setEntries(undefined); setInside(new Map());
    // With ".git" too, which says that this is a project.
    api.list(folder, true, true).then((reply) => {
      if (!live) return;
      if (!Array.isArray(reply?.entries)) throw new Error("Files could not read this folder.");
      setEntries(reply.entries);
    }).catch((e) => { if (live) setFailed(explain(e)); });
    return () => { live = false; };
  }, [folder, attempt]);

  const loose = useMemo(() => looseFiles(entries ?? []), [entries]);
  const groups = useMemo(() => groupFiles(loose, way), [loose, way]);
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
  const staying = loose.filter((file) => !grouped.has(file.path));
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
          ? <input class="inp tidy-name" aria-label="Folder name" aria-invalid={!!group.problem} value={group.name} ref={(el) => { if (el && el.ownerDocument.activeElement !== el && !el.dataset.met) { el.dataset.met = "1"; el.focus(); el.select(); } }}
              onInput={(e) => rename(group.id, e.currentTarget.value)} onBlur={() => { if (!group.problem) setNaming(undefined); }}
              onKeyDown={(e) => {
                if (e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
                e.preventDefault(); e.stopPropagation();
                if (e.key === "Escape") setNames((before) => { const next = new Map(before); next.delete(group.id); return next; });
                if (e.key === "Escape" || !group.problem) { setNaming(undefined); e.currentTarget.closest("section")?.querySelector<HTMLElement>("input[type=checkbox]")?.focus(); }
              }} />
          : <><h3>{title}</h3><IconButton icon="edit" size={14} label={`Rename the folder ${title}`} onClick={() => setNaming(group.id)} /></>}
        <span class="toolbar-grow" />
        <span class="tidy-count">{group.exists && !group.problem && <span class="tidy-exists">Existing folder</span>}{group.problem || group.moving === group.files.length ? plural(group.files.length, "file") : `${group.moving} of ${plural(group.files.length, "file")}`}</span>
      </div>
      {group.problem && <p class="tidy-wrong" role="alert"><Icon name="warn" size={12} /> {group.problem}</p>}
      <ul>{shown.map((file) => <li key={file.path} class={file.clash || file.out ? "left" : undefined}>
        <Checkbox checked={!file.out && !file.clash} disabled={!!file.clash} onChange={(take) => leave([file.path], !take)}
          label={<span class="tidy-file"><Icon name={fileIcon({ kind: "file", name: file.name })} size={14} /><span class="tidy-file-name" title={file.name}>{file.name}</span>{file.clash && <span class="tidy-clash">{file.clash}</span>}</span>} />
      </li>)}</ul>
      {files.length > shown.length || all ? <button type="button" class="tidy-more" aria-expanded={all} onClick={() => toggleOpen(group.id)}>{all ? "Show fewer" : `Show ${files.length - shown.length} more`}</button> : null}
    </section>;
  };

  const say = wrong ? `${plural(wrong, "folder needs", "folders need")} another name first.`
    : moves.length ? `Nothing has moved yet. One Undo puts it all back.${clashes ? ` ${plural(clashes, "file stays", "files stay")}, because the name is taken there.` : ""}`
    : groups.length ? "Nothing is ticked, so nothing would move." : "";
  return <Sheet title={`Tidy ${here}`} sub="Puts the loose files in this folder into folders. Folders, hidden files and blocked files stay as they are." width={520} scrim onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!ready} onClick={() => { if (ready) setRefused(onTidy(moves, { way, asPlanned: !names.size && !out.size && !looksLikeCode(entries ?? []) }) ?? ""); }}>{moveWords(moves)}</Button></>}>
    <div class="tidy-way"><Segmented kind="choice" label="How to group the files" items={WAYS} value={way} onChange={(next) => { setWay(next); setNaming(undefined); }} /></div>
    {failed && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Retry</Button>}>{failed}</Banner>}
    {refused && <Banner tone="danger" role="alert" dismissLabel="Dismiss message" onDismiss={() => setRefused("")}>{refused}</Banner>}
    {!entries && !failed && <p class="tidy-wait" role="status"><Spinner /> Reading {here}…</p>}
    {entries && <>
      {looksLikeCode(entries) && loose.length > 0 && <Banner tone="warn">This looks like the folder of a code project. Moving its files can stop it from working.</Banner>}
      {groups.length > 0 && <p class="tidy-say" role="status">{say}</p>}
      {!loose.length ? <EmptyPanel size="compact" icon="folder" title="No loose files here" body="Everything in this folder is already in a folder." />
        : !groups.length && <EmptyPanel size="compact" icon="folder" title={NO_GROUPS[way][0]} body={NO_GROUPS[way][1]} />}
      {plan.map(section)}
      {groups.length > 0 && staying.length > 0 && <details class="tidy-stay">
        <summary>{plural(staying.length, "file stays", "files stay")} where {staying.length === 1 ? "it is" : "they are"}, in no clear group</summary>
        <ul>{staying.map((file) => <li key={file.path}>{file.name}</li>)}</ul>
      </details>}
    </>}
  </Sheet>;
}
