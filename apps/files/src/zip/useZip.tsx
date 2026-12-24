// Open and make zip files (Labs, `labsZip`): a zip file shows what is in it, "Make a zip" is a row where a file or a folder has its
// actions, and one job at a time runs with its progress, Stop and Undo. With the switch off nothing is read, shown or kept.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { focusFell } from "../focus";
import { useLabSwitch } from "../labSwitch";
import { lazyPanel } from "../lazyPanel";
import type { MoreRow } from "../MoreMenu";
import { parentPath } from "../policy";
import type { InPlan, InResult } from "./make";
import type { Failed, OutPlan } from "./takeout";
import { ZipLine, type Ended, type Running } from "./ZipLine";

export const ZIP_KEY = "labsZip";
/** The Undo is offered as long as Files' other ones. */
const UNDO_MS = 10 * 60_000;
const ZipView = lazyPanel(() => import("./ZipView").then((m) => m.ZipView));
const MakeDialog = lazyPanel(() => import("./MakeDialog").then((m) => m.MakeDialog));

export const isZip = (path: string): boolean => /\.zip$/i.test(path);
export interface ZipTarget { path: string; dir: boolean }

export interface ZipHost {
  workspace: string | undefined;
  /** The open file, and whether the preview it is in can be seen. */
  selection: string | null;
  previewSeen: boolean;
  narrow: boolean;
  busy: boolean;
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one every file action uses. */
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  guard: (action: () => void) => void;
  /** The item went to Trash: the view moves off it. */
  gone: (path: string) => void;
  /** Read the folder on screen again. */
  refresh: () => void;
  /** Show a folder, or a file in its folder, in the list. */
  show: (path: string, dir: boolean) => void;
  focusList: () => void;
  /** The folder on screen. */
  folder: string;
}
export interface Zipping {
  on: boolean;
  rows: (path: string, dir: boolean) => MoreRow[];
  /** Several items into one zip in the folder on screen; nothing while the switch is off. */
  many?: (items: readonly ZipTarget[]) => void;
  /** What is inside the open file, when it is a zip. */
  view: (path: string, size: number, key: number) => ComponentChildren;
  /** The job's line, in the one place where it can be seen: under the list or under the preview. */
  line: (place: "list" | "preview") => ComponentChildren;
  layer: ComponentChildren;
}

export interface TakeJob { zip: string; size: number; plan: OutPlan; whole: boolean }

export function useZip(host: ZipHost): Zipping {
  const on = useLabSwitch(ZIP_KEY);
  const now = useRef(host);
  now.current = host;
  const live = useRef(true), stop = useRef(false);
  useEffect(() => () => { live.current = false; }, []);
  const [running, paint] = useState<Running>();
  const [ended, setEnded] = useState<Ended>();
  const [making, setMaking] = useState<{ workspace: string | undefined; items: readonly ZipTarget[]; folder: string }>();
  const asked = on && making?.workspace === host.workspace ? making : undefined;
  useEffect(() => { setEnded(undefined); setMaking(undefined); }, [host.workspace, on]);
  useEffect(() => { if (!ended) return; const timer = setTimeout(() => setEnded(undefined), UNDO_MS); return () => clearTimeout(timer); }, [ended]);
  useEffect(() => { if (on && host.workspace) void import("./jobs").then((m) => m.clearParts(host.workspace)); }, [on, host.workspace]);

  // A button that was pressed goes away or waits while a job runs: the keyboard goes on from the list beside it.
  const had = useRef(false);
  useEffect(() => {
    if (!had.current && !running && !ended) return;
    had.current = !!running || !!ended;
    const frame = requestAnimationFrame(() => {
      if (!focusFell()) return;
      const { narrow, previewSeen, focusList } = now.current, side = document.querySelector<HTMLElement>(".zip-list") ?? (narrow ? document.querySelector<HTMLElement>(".preview-column") : null);
      if (previewSeen && side) side.focus({ preventScroll: true }); else focusList();
    });
    return () => cancelAnimationFrame(frame);
  }, [!!running, ended]);

  type Lib = typeof import("./jobs");
  const start = (first: Running, work: (lib: Lib, tools: { disk: ReturnType<Lib["workspaceDisk"]>; watch: { go: () => boolean; progress: (bytes: number, files: number) => void; words: (e: unknown) => string } }) => Promise<Omit<Ended, "what" | "zip">>) => {
    if (!now.current.available()) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
    void now.current.run(async (current) => {
      const lib = await import("./jobs"), workspace = mini.context?.workspace;
      stop.current = false;
      setEnded(undefined); paint(first);
      let drawn = 0;
      try {
        const done = await work(lib, { disk: lib.workspaceDisk(workspace), watch: {
          go: () => !stop.current && live.current && current(), words: explain,
          // Drawn a few times a second at most: a job of many small files says each one.
          progress: (bytes, files) => { const at = Date.now(); if (!live.current || at - drawn < 80) return; drawn = at; paint((r) => r && { ...r, bytes, files }); },
        } });
        if (!live.current || !current()) return;
        setEnded({ ...done, what: first.what, zip: first.zip });
        now.current.refresh();
      } finally { if (live.current) paint(undefined); }
    });
  };
  const take = ({ zip, size, plan, whole }: TakeJob) => start({ what: "out", zip, files: 0, total: plan.files.length, bytes: 0, size: plan.bytes, stopping: false }, async (lib, { disk, watch }) => {
    const read = lib.rangeOf(disk, zip, size, () => new lib.JobStopped("The zip changed while it was open. Open it again."));
    const out = await lib.takeOut(plan, parentPath(zip), whole, read, disk, watch);
    return { words: lib.outWords(out, zip), failed: out.failed, made: out.made, show: out.folder ? { path: out.folder, dir: true } : undefined, wrong: !!out.broke || out.failed.length > 0 };
  });
  const made = (lib: Lib, out: InResult, drafts: boolean): Omit<Ended, "what" | "zip"> => {
    const words = lib.madeWords(out);
    return { words: out.path && drafts ? `${words} Your unsaved edits are not in it.` : words, failed: out.failed, made: out.path ? [out.path] : [], show: out.path ? { path: out.path, dir: false } : undefined, wrong: !!out.broke || out.failed.length > 0 };
  };
  const make = (plan: InPlan, folder: string, name: string, drafts: boolean) => start({ what: "in", zip: folder ? `${folder}/${name}` : name, files: 0, total: plan.files, bytes: 0, size: plan.bytes, stopping: false }, async (lib, { disk, watch }) => {
    return made(lib, await lib.makeZip(plan, folder, name, disk, watch), drafts);
  });
  /** One file has nothing to decide, so it is packed at once. */
  const single = ({ path }: ZipTarget) => { const folder = parentPath(path), drafts = host.holdsDraft(path); start({ what: "in", zip: path, files: 0, total: 1, bytes: 0, size: 0, stopping: false }, async (lib, { disk, watch }) => {
    const facts = await disk.stat(path);
    if (!facts || facts.dir) throw new Error(`${path} is no longer in this place.`);
    const pick = { path, dir: false, size: facts.size, mtime: facts.mtime }, plan = await lib.planZip([pick], disk, watch.go, () => {});
    if (plan.refused || !plan.files) throw new Error(plan.refused ?? "This file can't go into a zip.");
    paint((r) => r && { ...r, size: plan.bytes });
    return made(lib, await lib.makeZip(plan, folder, lib.zipNameFor([pick], folder), disk, watch), drafts);
  }); };
  /** A folder or several items: how much it is and what stays out is shown first. */
  const ask = (items: readonly ZipTarget[], folder: string) => {
    if (!now.current.available()) { mini.ui.toast("Files is still busy with another change. Try again in a moment."); return; }
    setMaking({ workspace: host.workspace, items, folder });
  };
  const undo = () => {
    const last = ended;
    if (!last?.made.length || !now.current.available()) return;
    const go = () => void now.current.run(async (current) => {
      const left: string[] = [], failed: Failed[] = [];
      for (const path of last.made) {
        if (!current()) return;
        try {
          const out = await api.trashItem(path);
          if (out?.item?.from !== path) throw new Error("Files could not confirm the move to Trash. Open Trash to check.");
          if (current()) now.current.gone(path);
        } catch (e) { left.push(path); failed.push({ name: path.slice(path.lastIndexOf("/") + 1), why: explain(e) }); }
      }
      if (!current()) return;
      const n = last.made.length - left.length, only = last.made[0] ?? "";
      setEnded({ what: last.what, zip: last.zip, words: !n ? "Nothing was moved to Trash." : last.made.length === 1 ? `Moved “${only.slice(only.lastIndexOf("/") + 1)}” to Trash.` : `Moved ${n} of ${last.made.length} items to Trash.`.replace(`${n} of ${n} `, `${n} `), failed, made: left, wrong: failed.length > 0, undone: true });
      now.current.refresh();
    });
    if (last.made.some(host.holdsDraft)) host.guard(go); else go();
  };

  // Where the line shows: with its own zip while that is open, else under whichever side can be seen.
  const job = running ?? ended;
  const inView = !!job && job.what === "out" && host.selection === job.zip && host.previewSeen;
  const place = inView || (host.narrow && host.previewSeen) ? "preview" : "list";
  if (!on && !running) return { on, rows: () => [], view: () => null, line: () => null, layer: null };
  const line = (where: "list" | "preview") => {
    if (!job || where !== place) return null;
    const show = ended?.show, seen = !show || (show.dir ? host.folder === show.path : host.folder === parentPath(show.path) && !(host.narrow && host.previewSeen));
    return <ZipLine running={running} ended={ended} busy={host.busy} onStop={() => { stop.current = true; paint((r) => r && { ...r, stopping: true }); }} onUndo={undo}
      onShow={show && !seen ? () => host.show(show.path, show.dir) : undefined} onDismiss={() => setEnded(undefined)} />;
  };
  const row = (path: string, dir: boolean): MoreRow => ({ key: "zip", label: dir ? "Make a zip…" : "Make a zip", icon: "box", disabled: host.busy, onSelect: () => { if (dir) ask([{ path, dir }], parentPath(path)); else single({ path, dir }); } });
  return {
    on,
    rows: (path, dir) => path && on ? [row(path, dir)] : [],
    many: on ? (items) => { const [only] = items; if (items.length === 1 && only && !only.dir) single(only); else if (items.length) ask(items, host.folder); } : undefined,
    view: (path, size, key) => on && isZip(path) ? <ZipView key={key} path={path} size={size} busy={host.busy} narrow={host.narrow} onTake={take} /> : null,
    line,
    layer: <>
      <span class="sr-only" role="status">{running ? running.stopping ? "Stopping…" : running.what === "out" ? "Taking files out…" : "Making the zip…" : ended?.words ?? ""}</span>
      {asked && <MakeDialog key={asked.items.map((i) => i.path).join("\n")} items={asked.items} folder={asked.folder} workspace={asked.workspace}
        onMake={(plan, name) => { setMaking(undefined); make(plan, asked.folder, name, asked.items.some((i) => host.holdsDraft(i.path))); }} onClose={() => setMaking(undefined)} />}
    </>,
  };
}
