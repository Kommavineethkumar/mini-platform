// What changed since your last commit (Labs, `labsGitMarks`): what App draws of it. The word at the end of a row, the Changed view,
// the switch over the open file, the rows of the menus and the history of a file. With the switch off, or no repository, every
// answer is empty and Files is as before.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { EmptyPanel, Segmented } from "@mini/kit";
import { holderOf } from "@mini/kit/src/gitFolders";
import { explain } from "../api";
import type { Preview } from "../core";
import { opensAsText } from "../handoff/sends";
import type { MoreRow } from "../MoreMenu";
import { askChanges, askPaths } from "./ask";
import { DiffPane } from "./DiffPane";
import { FileHistory } from "./FileHistory";
import { patchSince } from "./gitHere";
import { filesWord, listText, markOf, NOT_IN_GIT, whereWords, type ChangedRow } from "./model";
import { TIMED, type FilesGit } from "./useFilesGit";
import { sinceCommit } from "./versions";
import "./changed.css";

export interface ChangedHost {
  git: FilesGit;
  workspace: string | undefined;
  folder: string;
  /** The Changed view is the list on screen. */
  viewing: boolean;
  /** Make it the list on screen. */
  view: () => void;
  selection: string | null;
  preview: Preview | null;
  /** The text being written here while it is not on disk yet. */
  draft: () => string | undefined;
  /** Kind and size of the open file, in words. */
  facts?: string;
  copy: (text: string) => Promise<boolean>;
  library: () => void;
}

export interface Changed {
  /** The word for the end of a row; nothing for a file that is as in the last commit. */
  mark: (path: string, kind: string) => ComponentChildren;
  /** The quiet second line of a row in the Changed view. */
  where: (row: ChangedRow) => string;
  /** Over the open file: the switch, and what changed while that is chosen. */
  pane: ComponentChildren;
  /** What changed stands in place of the file. */
  covers: boolean;
  /** The open file is not on disk any more. */
  gone: boolean;
  /** Show the file itself: the open one, or one about to be opened. */
  file: (path?: string) => void;
  /** The line of the file that the change on screen begins at. */
  line: () => number | undefined;
  history: (path: string) => MoreRow[];
  /** Rows for the folder's More: first in the Changed view, else the one that opens it. */
  rows: MoreRow[];
  /** The list has no rows to show: why. */
  empty: ComponentChildren;
  summary: string;
  layer: ComponentChildren;
}

const NAMES = { left: "your last commit", right: "the file now" };

export function useChanged(host: ChangedHost): Changed {
  const { git, workspace, folder, viewing, selection, preview } = host;
  const { changes, counts, here, why } = git;
  const [chosen, setChosen] = useState<{ path: string; as: "file" | "changed" }>();
  const [history, setHistory] = useState<{ workspace: string | undefined; path: string; was?: string }>();
  const [handing, setHanding] = useState(false);
  const line = useRef<number>();
  const seen = useRef({ answer: git.answer, n: 0 });
  if (seen.current.answer !== git.answer) seen.current = { answer: git.answer, n: seen.current.n + 1 };
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  useEffect(() => { if (history && (!git.on || history.workspace !== workspace)) setHistory(undefined); }, [git.on, workspace, history]);

  /** Of several projects: the one this path is in, and those in the folder on screen. */
  const kept = (path: string) => !git.projects.length || holderOf(path, git.projects) !== null;
  const inside = git.projects.filter((d) => !folder || d.startsWith(`${folder}/`)), several = inside.length > 1 && !kept(`${folder}/`);
  const of = several ? inside.filter((d) => (counts.get(d) ?? 0) > 0) : [];

  const change = selection === null ? undefined : changes.get(selection);
  const gone = change?.mark === "deleted" && !preview;
  // A new file is new in every line: the file itself shows that.
  const compares = !!change && !change.folder && (gone || (change.mark !== "deleted" && change.mark !== "new" && opensAsText(change.path, preview)));
  const covers = compares && (gone || (chosen?.path === selection ? chosen.as === "changed" : viewing));
  const draft = covers ? host.draft() : undefined;
  const pane = change && compares && <DiffPane key={change.path} away={!covers} facts={host.facts} names={NAMES} label={`What changed in ${change.path} since your last commit`}
    stamp={`${git.head} ${seen.current.n}`} load={() => sinceCommit(change, host.draft())} lineNow={(at) => { line.current = at; }}
    lead={!gone && <Segmented<"file" | "changed"> label="Show" value={covers ? "changed" : "file"} onChange={(as) => setChosen({ path: change.path, as })} items={[{ value: "file", label: "File" }, { value: "changed", label: "What changed" }]} />}
    note={draft !== undefined ? "This includes your edits here that are not saved yet." : change.from && !gone ? `It was called ${change.from} in your last commit.` : undefined} />;

  const copyList = () => void host.copy(listText(here)).then((ok) => { if (ok) mini.ui.toast(`Copied the names of ${filesWord(here.length)}`); else mini.ui.toastError("Files could not copy the list."); });
  const ask = async () => {
    const paths = askPaths(here), from = workspace;
    setHanding(true);
    try {
      const patch = paths.length ? (await patchSince("HEAD", paths)).patch : "";
      if (!live.current || from !== mini.context?.workspace) return;
      const sent = askChanges(patch, here, folder, host.draft() !== undefined);
      if (sent) await mini.intents.send(sent); // what went wrong there, Mini has said itself
      else mini.ui.toast(paths.length ? "There is nothing left to hand over" : "These files may hold passwords or keys, so nothing was handed over");
    } catch (e) { if (live.current) mini.ui.toastError(`Files could not hand the changes to the Agent. ${explain(e)}`); }
    finally { if (live.current) setHanding(false); }
  };
  const rows: MoreRow[] = !git.on ? [] : !viewing ? [{ key: "git-changed", label: "Changed since last commit", icon: "branch", onSelect: host.view }]
    : here.length ? [
      { key: "git-copy", label: "Copy the list of changed files", icon: "copy", onSelect: copyList },
      { key: "git-ask", label: "Ask the Agent what changed here", icon: "agent", agent: true, disabled: handing, onSelect: () => void ask() },
    ] : [];

  return {
    pane, covers, gone, rows,
    mark(path, kind) {
      const own = git.ready ? markOf(changes, counts, path, kind) : undefined;
      return own && <span class="row-meta git-mark" data-mark={own.mark}>{own.words}</span>;
    },
    where: whereWords,
    file: (path = selection ?? undefined) => { if (path !== undefined) setChosen({ path, as: "file" }); },
    line: () => covers ? line.current : undefined,
    history: (path) => {
      const c = changes.get(path);
      return git.ready && kept(path) && c?.mark !== "new" && !c?.folder ? [{ key: "git-history", label: "History of this file", icon: "history", onSelect: () => setHistory({ workspace, path, ...(c?.from ? { was: c.from } : {}) }) }] : [];
    },
    empty: !viewing ? null : why && !git.ready ? <EmptyPanel size="compact" fill icon={why.kind === "access" ? "lock" : why.kind === "failed" ? "warn" : "info"} title="No changes to show" body={why.words}
        action={why.kind === "access" ? { label: "Open in Library", onClick: host.library } : why.kind === "failed" ? { label: "Try again", icon: "refresh", onClick: git.refresh } : undefined} />
      : git.ready && !here.length && !inside.length && !kept(`${folder}/`) ? <EmptyPanel size="compact" fill icon="info" title="No changes to show" body={NOT_IN_GIT.words} />
      : git.ready && !here.length ? <EmptyPanel size="compact" fill icon="check" title={folder ? "Nothing in this folder has changed" : "Nothing has changed"} body={several ? "Every project here is as in its last commit." : "Everything is as in your last commit."} />
      : !git.rows ? <p class="muted" role="status">Reading what changed…</p> : null,
    summary: `${filesWord(here.length)} changed ${!several ? "since your last commit" : of.length === 1 ? `in ${of[0]} since its last commit` : `in ${of.length} projects, each since its last commit`}${here.length > TIMED ? `. Only the first ${TIMED} are in order of time.` : ""}`,
    layer: history && history.workspace === workspace && git.on && <FileHistory path={history.path} was={history.was} onClose={() => setHistory(undefined)} />,
  };
}
