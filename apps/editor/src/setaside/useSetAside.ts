// Set changes aside: what is set aside in the workspace's repository, and what the person's presses do with it. Everything goes
// through the Editor's own `host.git`, as a commit does (../commit/job.ts), whose one press at a time and answer this uses too.
// Only some of the files is more than that call can do, so it goes to Terminal's prompt as a command. The list is asked for when
// the labs that read git heard something new, never on a clock, and nothing is asked while they are off.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { platformKind } from "@mini/kit/src/platform";
import { mini } from "@mini/sdk";
import type { GitStashSaved } from "@mini/types";
import type { BranchFiles } from "../branchfiles/useBranchFiles";
import type { Said } from "../commit/job";
import type { Change, FileDiff } from "../commit/changes";
import type { CommitView } from "../commit/useCommit";
import { putAtPrompt, sentPath } from "../handOff";
import { join, toHostPath } from "../paths";
import { repoHere } from "../repos/here";
import { type Aside, asideFiles, type AsideFile, broughtBack, clashWords, filesWord, inTheWay, saveFirst, someCommand, tidyWords } from "./model";

/** Entries whose files are read without being asked for; the others when they are looked at. */
const READ = 6;

export interface SetAsideDeps {
  commits: Pick<CommitView, "on" | "host" | "look">;
  branches: Pick<BranchFiles, "on" | "git" | "look">;
  /** The open files with edits that are not on disk. */
  unsaved(): string[];
  save(path: string): void;
  /** Files changed on disk. */
  after(): void;
}

/** The dialog that is open. */
export type Ask = { what: "save"; files: Change[]; all: Change[]; /** Changed files in the folder, however many are listed. */ total: number; idea: string } | { what: "look"; sha: string } | { what: "delete"; sha: string; back: boolean };

export interface SetAside {
  /** Null: git can't be asked, or can't do this here. */
  list: Aside[] | null;
  branch: string | null;
  ask: Ask | null;
  /** What was set aside on the branch the person just came back to. */
  here: Aside | null;
  notHere(): void;
  open(ask: Ask | null): void;
  unsaved(): string[];
  save(path: string): void;
  /** All changes of the folder, new files too. */
  all(words: string): Promise<void>;
  /** The command for only these, at Terminal's prompt; else why there is none. */
  some(files: readonly Change[], all: readonly Change[], words: string): string | null;
  read(sha: string): void;
  diff(f: AsideFile): Promise<FileDiff>;
  bringBack(sha: string): Promise<void>;
  drop(sha: string): Promise<void>;
}

/** What went wrong, in words: loads when something did. */
const plainTrouble = async (e: unknown, start: string) => (await import("../commit/trouble")).plainTrouble(e, start);
const reasonOf = (e: unknown) => (e as { detail?: { reason?: unknown; files?: unknown } } | null)?.detail;

export function useSetAside(d: SetAsideDeps): SetAside {
  const { commits, branches } = d, on = commits.on || branches.on;
  const [list, setList] = useState<Aside[] | null>(null), [ask, open] = useState<Ask | null>(null), [branch, setBranch] = useState<string | null>(null);
  const [cameTo, setCameTo] = useState<string | null>(null);
  const now = useRef(d); now.current = d;
  const listRef = useRef(list); listRef.current = list;
  /** The files of each entry never change: an entry is a commit. */
  const files = useRef(new Map<string, AsideFile[] | null>()), turn = useRef(0);
  const put = useCallback((next: Aside[] | null) => { listRef.current = next; setList(next); }, []);
  const repo = () => { const r = now.current.commits.on ? now.current.commits.host.state().repo : repoHere.dir && toHostPath(repoHere.dir); return r ? { repo: r } : {}; };

  /** The repository's folder in the workspace folder; "" is that folder itself. git names a set-aside file from the repository. */
  const under = () => now.current.commits.on ? repoHere.tops.get(repo().repo ?? "") ?? "" : repoHere.dir;

  const readFiles = useCallback(async (sha: string) => {
    if (files.current.get(sha)) return;
    const mine = turn.current;
    const got = await (async () => {
      const c = await mini.git.commitInfo({ ...repo(), rev: sha }), extra = c.parents[2];
      return [...asideFiles(c.files, sha), ...(extra ? asideFiles((await mini.git.commitInfo({ ...repo(), rev: extra })).files, extra) : [])];
    })().catch(() => null);
    if (mine !== turn.current) return;
    files.current.set(sha, got);
    if (listRef.current) put(listRef.current.map((a) => (a.sha === sha ? { ...a, files: got } : a)));
  }, [put]);

  const running = useRef<Promise<void> | null>(null), again = useRef(false);
  const look = useCallback((): Promise<void> => {
    if (running.current) { again.current = true; return running.current; }
    const once = async () => {
      const mine = turn.current, got = await (async () => mini.git.stashList(repo()))().catch(() => null);
      if (mine !== turn.current) return;
      // Set aside or brought back in Terminal meanwhile: what the last press here did is no longer the news.
      const { host } = now.current.commits, was = listRef.current;
      if (got && was && !host.state().busy && got.map((s) => s.sha).join() !== was.map((a) => a.sha).join()) host.hush();
      put(got?.map(({ sha, branch: b, message, at }) => ({ sha, branch: b, message, at, files: files.current.get(sha) })) ?? null);
      await Promise.all((got ?? []).slice(0, READ).map((s) => readFiles(s.sha)));
    };
    running.current = (async () => { do { again.current = false; await once(); } while (again.current); })().finally(() => { running.current = null; });
    return running.current;
  }, [put, readFiles]);

  // The labs' own looks are the moments to look too: one that ends has a new answer of git's.
  useEffect(() => {
    if (!commits.on) return;
    let { status: was, refs } = commits.host.state().git;
    const heard = () => {
      const s = commits.host.state();
      setBranch(s.branch);
      if (s.seen !== "repo" || s.git.status === was) return;
      // Most answers are of a save, and nothing was set aside or brought back by one: then the list is still right.
      const same = !!listRef.current && !!refs && s.git.refs === refs;
      was = s.git.status; refs = s.git.refs;
      if (!same) void look();
    };
    setBranch(commits.host.state().branch);
    if (was) void look();
    return commits.host.subscribe(heard);
  }, [commits.on, commits.host, look]);
  const git = branches.git, last = useRef<{ dir: string; branch: string } | null>(null);
  useEffect(() => {
    if (!git) return;
    if (!commits.on) { setBranch(git.current); void look(); }
    // Another project in the same folder came to the front: that is no change of branch.
    if (last.current?.dir !== git.dir) setCameTo(null); else if (last.current.branch !== git.current) setCameTo(git.current);
    last.current = { dir: git.dir, branch: git.current };
  }, [git, commits.on, look]);
  useEffect(() => {
    const reset = () => { turn.current++; files.current.clear(); last.current = null; put(null); open(null); setBranch(null); setCameTo(null); };
    if (!on) { reset(); return; }
    return mini.on("context", reset);
  }, [on, put]);

  return useMemo<SetAside>(() => {
    const { host } = commits;
    const unsaved = () => now.current.unsaved();
    const settled = async () => {
      now.current.after();
      if (now.current.commits.on) await host.look(true); else now.current.branches.look();
      await look();
    };
    const no = (text: string): Said => ({ text, tone: "note" });
    const nameOf = (sha: string) => listRef.current?.find((a) => a.sha === sha);
    return {
      list, branch, ask, open, unsaved, save: (p) => now.current.save(p),
      here: cameTo && cameTo === git?.current ? list?.find((a) => a.branch === cameTo) ?? null : null,
      notHere: () => setCameTo(null),
      all: (words) => host.during(async () => {
        const open = unsaved();
        if (open.length) return no(saveFirst(open, "then set the changes aside. Nothing was changed."));
        const message = tidyWords(words);
        let done: GitStashSaved;
        try { done = await mini.git.stashSave({ ...repo(), ...(message ? { message } : {}) }); }
        catch (e) { await settled(); const t = await plainTrouble(e, "Could not set the changes aside."); return { ...no(t.text), trouble: t }; }
        await settled();
        if (!done.stash) return no("There was nothing to set aside.");
        const n = nameOf(done.stash.sha)?.files?.length;
        return { tone: "done", text: `Set ${n ? filesWord(n) : "your changes"} aside.${done.files.length ? "" : " The folder reads as it did at your last commit."}` };
      }),
      some: (chosen, all, words) => {
        const dir = under(), cut = (f: string) => (dir && f.startsWith(`${dir}/`) ? f.slice(dir.length + 1) : f);
        const own = (list: readonly Change[]) => (dir ? list.map((f) => ({ ...f, path: cut(f.path), paths: f.paths.map(cut), ...(f.from ? { from: cut(f.from) } : {}) })) : list);
        const c = someCommand(own(chosen), own(all), words, platformKind() === "windows");
        if ("why" in c) return c.why;
        void putAtPrompt(c.command, dir ? sentPath(dir) : undefined);
        return null;
      },
      read: (sha) => { void readFiles(sha); },
      async diff(f) {
        const p = await mini.git.diff({ ...repo(), commit: f.rev, paths: f.from ? [f.from, f.path] : [f.path] });
        return (await import("../commit/model")).rowsOf(p.patch ?? "", p.truncated);
      },
      bringBack: (sha) => host.during(async () => {
        await readFiles(sha);
        const mine = nameOf(sha)?.files ?? [], dir = under(), at = (f: string) => (dir ? join(dir, f) : f);
        const open = unsaved().filter((p) => mine.some((f) => at(f.path) === p || (f.from && at(f.from) === p)));
        if (open.length) return no(saveFirst(open, "then commit or set aside what you saved. Nothing was brought back yet."));
        try {
          const { restored } = await mini.git.stashRestore({ ...repo(), ref: sha });
          await settled();
          setCameTo(null);
          return restored.conflicts.length ? no(clashWords(restored.conflicts)) : { tone: "done", text: mine.length ? broughtBack(mine.length) : "Brought your changes back." };
        } catch (e) {
          await settled();
          const why = reasonOf(e);
          if (why?.reason === "would_overwrite") return no(inTheWay(Array.isArray(why.files) ? why.files.filter((f): f is string => typeof f === "string") : []));
          if (why?.reason === "no_such_stash") return no("These changes are not set aside any more. They were brought back or deleted somewhere else.");
          if (why?.reason === "unresolved" || why?.reason === "in_progress") return no("There are conflicts to settle first. What you set aside is still kept.");
          const t = await plainTrouble(e, "Could not bring the changes back. What you set aside is still kept.");
          return { ...no(t.text), trouble: t };
        }
      }),
      drop: (sha) => host.during(async () => {
        try { await mini.git.stashDrop({ ...repo(), ref: sha }); }
        catch (e) { if (reasonOf(e)?.reason !== "no_such_stash") { const t = await plainTrouble(e, "Could not delete it."); return { ...no(t.text), trouble: t }; } }
        await settled();
        return { tone: "done", text: "Deleted the set-aside copy." };
      }),
    };
  }, [list, branch, ask, cameTo, git, commits.host, look, readFiles]);
}
