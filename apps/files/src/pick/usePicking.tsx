// Pick several files (Labs, `labsPick`): App hands this what the list shows and the guards it already keeps; it answers with
// what the rows, the keyboard and the foot of the list need. With the switch off every answer is "not mine" and nothing is drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { sendTo } from "@mini/sdk/sendTo";
import { Icon } from "@mini/kit";
import { FolderPicker, RenameSheet } from "../later";
import { useLabSwitch } from "../labSwitch";
import type { MoreRow } from "../MoreMenu";
import { countItems, failedWords, resultWords, runJob, undoJob, type JobItem, type JobKind } from "./job";
import { topMost, type NamePlan, type PickedItem } from "./names";
import { JobLine, JobProgress, PickBar } from "./PickFoot";
import { wayBack } from "../handle/wayBack";
import { namesRequest } from "./sendNames";
import { ownerOn, steps, useJobs, type JobHost, type Jobs } from "./useJobs";
import { leafName, usePicks, type PickRow } from "./usePicks";
import { startZip, ZIP_KEY } from "../zip/start";
import "./pick.css";

export const PICK_KEY = "labsPick";

export interface PickHost extends JobHost {
  folder: string;
  /** Anything else that makes this another list: the filter and the search. */
  view: string;
  shown: readonly PickRow[];
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** Ask before unsaved edits are dropped, then go on. */
  guard: (action: () => void) => void;
  refuse: (words: string) => void;
  copy: (text: string) => Promise<boolean>;
  /** Compare two files, while Labs' Compare two files is on. */
  compare?: (a: string, b: string) => void;
  /** Get the picked pictures ready to send, while Labs' Pictures ready to send is on. */
  ready?: { some: (rows: readonly PickRow[]) => boolean; open: (rows: readonly PickRow[], started: () => void) => void };
  /** Make a PDF of the photos among the picked items, while that lab is on and there is one. */
  papers?: (items: readonly PickRow[]) => (() => void) | undefined;
  /** "Add to project…" for the picked items, while that lab is on. */
  project?: (items: readonly PickRow[]) => MoreRow[];
  /** Mark the picked items to come back to, while that lab is on. `done` runs once they are marked. */
  mark?: (items: readonly PickRow[], done: () => void) => void;
  /** Add the picked items to a collection, while that lab is on. `done` runs once they are in it. */
  collect?: (items: readonly PickRow[], done: () => void) => void;
  /** Put the pages of the picked PDFs together, while Labs' Arrange PDF pages is on and there is one. */
  pages?: (items: readonly PickRow[]) => { label: string; open: () => void } | undefined;
  /** Make a table with one row for each picked file, while that lab is on and there are at least two papers. */
  table?: (items: readonly PickRow[]) => (() => void) | undefined;
  /** Make the picked PDFs smaller, while Labs' Make a PDF smaller is on and there is one. */
  smaller?: (items: readonly PickRow[], started: () => void) => { label: string; open: () => void } | undefined;
  /** The menu row that runs a recipe on the picked items (runOn.ts), or none. */
  runOn?: (rows: readonly PickRow[]) => MoreRow[];
  /** Share the picked files with the team, while Labs' Shared files is on in a team workspace. `done` runs once all of them went. */
  share?: { label: string; open: (paths: string[], done: () => void) => void };
}

export interface Picking {
  on: boolean;
  /** At least one row is picked, so every row shows its box. */
  active: boolean;
  has: (path: string) => boolean;
  /** Answers true when the press picked something, so the row is not opened. */
  press: (event: MouseEvent, row: PickRow, open: string | null) => boolean;
  /** A key on the list itself. True when it was one of ours. */
  key: (event: KeyboardEvent, current: string | null | undefined) => boolean;
  /** Shift with an arrow: everything between is picked. */
  extend: (event: KeyboardEvent, from: string | null | undefined, to: string) => boolean;
  /** Under the list; `summary` is what stands there while nothing is picked. */
  foot: (summary: ComponentChildren) => ComponentChildren;
  layers: ComponentChildren;
  /** The one job over many items, and its Undo, which tidying a folder (tidy/) runs through too. */
  jobs: Jobs;
  /** Takes back the job with this id, asking about unsaved edits first. */
  undoJob: (id: number) => void;
  /** What Copy and Cut take (clip/): the picked items, without those that go along with a picked folder. */
  chosen: readonly string[];
  /** Moves or copies these as one job, whether picking is on or not. False while Files is busy. */
  begin: (kind: "move" | "copy", paths: readonly string[], folder: string) => boolean;
}

export function usePicking(host: PickHost): Picking {
  const on = useLabSwitch(PICK_KEY);
  const scope = JSON.stringify([host.workspace, host.folder, host.view]);
  const picks = usePicks(on, scope, host.shown, host.refuse);
  const jobs = useJobs(host);
  const zipping = useLabSwitch(ZIP_KEY); // Look inside a zip (Labs: zip/)
  const [chooser, setChooser] = useState<{ verb: "Move" | "Copy"; items: PickRow[]; scope: string }>();
  const [renaming, setRenaming] = useState<{ items: PickedItem[]; scope: string }>();
  // What was chosen belongs to the list it was chosen in, and a job's line to its workspace.
  useEffect(() => { setChooser(undefined); setRenaming(undefined); }, [scope, on]);
  const start = (kind: JobKind, items: JobItem[], folder?: string, owner = PICK_KEY) => {
    if (!items.length || !host.available()) return;
    const go = () => {
      setChooser(undefined); setRenaming(undefined); picks.clear();
      jobs.start({ owner, kind, total: items.length, run: (watch) => runJob(kind, items, folder, steps, watch), back: (job, watch) => undoJob(job, steps, watch) });
    };
    // Unsaved edits are asked about before their file is moved or trashed, as for one file. A rename and a copy keep them.
    if ((kind === "move" || kind === "trash") && items.some((item) => host.holdsDraft(item.path))) { setChooser(undefined); host.guard(go); } else go();
  };
  const undo = (id = jobs.ended?.id) => {
    if (id === undefined) return;
    const back = jobs.toUndo(id);
    if (!back.length || !host.available()) return;
    const go = () => { setChooser(undefined); setRenaming(undefined); picks.clear(); jobs.undoOne(id); };
    if (back.some((d) => d.to && host.holdsDraft(d.to))) host.guard(go); else go();
  };
  const choose = (verb: "Move" | "Copy") => { if (host.available()) setChooser({ verb, items: topMost(picks.picked), scope }); };
  const pickFolder = (folder: string) => {
    if (!chooser || chooser.scope !== scope) { setChooser(undefined); return; }
    start(chooser.verb === "Move" ? "move" : "copy", chooser.items.map(({ path }) => ({ path })), folder);
  };
  const rename = (plans: NamePlan[]) => {
    if (!renaming || renaming.scope !== scope) { setRenaming(undefined); return undefined; }
    // Deepest first (search results, the tree): a name inside a picked folder is given before that folder's own changes its path.
    const depth = (plan: NamePlan) => plan.path.split("/").length;
    start("rename", [...plans].sort((a, b) => depth(b) - depth(a)).map((plan) => ({ path: plan.path, name: plan.next })));
    return undefined;
  };
  const copyNames = () => {
    const names = picks.picked.map((row) => leafName(row.path));
    void host.copy(names.join("\n")).then((ok) => {
      if (ok) mini.ui.toast(names.length === 1 ? "Copied the name" : `Copied ${names.length} names`);
      else mini.ui.toastError("Files could not copy the names.");
    });
  };
  /** The picked names to an app the person picks. They stay picked, and the keyboard goes back to the list when nothing went. */
  const sendNames = async () => { const req = namesRequest(picks.picked, host.folder, await wayBack("folder", host.folder)); if (req) void sendTo(mini, req, host.focusList); };
  const clear = () => { picks.clear(); host.focusList(); };
  const chosen = useMemo(() => chooser?.items.map((row) => row.path) ?? [], [chooser]);
  const active = picks.picked.length > 0;
  const busy = !!jobs.running;

  // Two files, and nothing else, can be compared.
  const [one, two] = picks.picked;
  const pair = host.compare && one && two && picks.picked.length === 2 && one.kind === "file" && two.kind === "file" ? () => host.compare?.(one.path, two.path) : undefined;
  // Folders are listed there as left out, with the reason; only folders is nothing to share.
  const { share } = host;
  const sharing = share && picks.picked.some((row) => row.kind !== "dir") ? { label: share.label, open: () => { if (host.available()) share.open(picks.picked.map((row) => row.path), clear); } } : undefined;
  const foot = (summary: ComponentChildren) => {
    // A finished job is said while the lab that ran it is on.
    // The preview shows its own job (zip/): once is enough.
    const beside = jobs.shownBeside.current, running = jobs.running?.tag && jobs.running.tag === beside ? undefined : jobs.running;
    const result = jobs.ended && ownerOn(jobs.ended.owner) && !(jobs.ended.tag && jobs.ended.tag === beside) ? jobs.ended.result : undefined;
    if (!on && !running && !result) return summary;
    // What did not work can be tried again without looking for each of them in the list.
    const missed = on && !active && jobs.ended?.owner === PICK_KEY && result && !result.undo ? result.failed.map((f) => f.path) : [];
    const again = missed.length && host.shown.some((row) => missed.includes(row.path)) ? () => { picks.these(missed); host.focusList(); } : undefined;
    const state = running ? <JobProgress job={running} onStop={jobs.stop} />
      : active ? <PickBar picks={picks} busy={busy} onMove={() => choose("Move")} onCopy={() => choose("Copy")}
        onRename={() => { if (host.available()) setRenaming({ items: picks.picked.map((row) => ({ path: row.path, name: leafName(row.path), kind: row.kind })), scope }); }}
        onTrash={() => start("trash", topMost(picks.picked).map(({ path }) => ({ path })))} onCopyNames={copyNames} onSend={() => void sendNames()} runOn={host.runOn?.(picks.picked)} onClear={clear} onCompare={pair} onReady={host.ready?.some(picks.picked) ? () => { if (host.available()) host.ready?.open(picks.picked, picks.clear); } : undefined}
        onZip={zipping ? () => { if (host.available()) { startZip(jobs, topMost(picks.picked), host.folder); picks.clear(); } } : undefined} share={sharing} project={host.project?.(picks.picked)} pages={picks.picked.length ? host.pages?.(picks.picked) : undefined} onTable={picks.picked.length ? host.table?.(picks.picked) : undefined} smaller={picks.picked.length ? host.smaller?.(picks.picked, clear) : undefined} onPapers={picks.picked.length ? host.papers?.(picks.picked) : undefined} onMark={host.mark && (() => { if (host.available()) host.mark?.(picks.picked, picks.clear); })} onCollect={host.collect && (() => { if (host.available()) host.collect?.(picks.picked, picks.clear); })} />
      : summary;
    // Said once per change: how many are picked, that a job began, and how it ended. Its steps are the progress bar's to say.
    const said = running ? "" : active ? `${countItems(picks.picked.length)} picked. ${picks.note}` : result ? resultWords(result) + (result.failed.length ? ` ${failedWords(result)}.` : "") : "";
    return <>
      <span class="sr-only" role="status">{said}</span>
      {result && !running && <JobLine job={result} busy={busy} onUndo={() => undo()} onShow={jobs.ended?.show} onPick={again} onDismiss={() => { jobs.dismiss(); host.focusList(); }} />}
      {state}
    </>;
  };

  return {
    on, active, foot, jobs, undoJob: undo, chosen: topMost(picks.picked).map((row) => row.path),
    begin(kind, paths, folder) {
      if (!host.available()) return false;
      start(kind, paths.map((path) => ({ path })), folder, "");
      return true;
    },
    has: picks.has,
    press(event, row, open) {
      if (!on) return false;
      const box = event.target instanceof Element && !!event.target.closest("[data-pick-box]");
      if (event.shiftKey) { picks.range(row.path, open); return true; }
      if (event.metaKey || event.ctrlKey || box) { picks.toggle(row); return true; }
      picks.startAt(row.path);
      return false;
    },
    key(event, current) {
      if (!on || !(event.currentTarget instanceof Element) || !/^(listbox|tree)$/.test(event.currentTarget.getAttribute("role") ?? "") || event.isComposing || event.altKey) return false;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && event.key.toLowerCase() === "a") { event.preventDefault(); picks.all(); return true; }
      // Ctrl and Space always picks, also while Space alone is Quick look's (look/).
      const own = event.key === " " && event.ctrlKey && !event.metaKey;
      if (mod && !own) return false;
      if (event.key === " ") {
        // Handled here even with nothing under the cursor, so Space does not also press the row button it is on.
        event.preventDefault();
        const row = host.shown.find((item) => item.path === current);
        if (row && !event.repeat) { if (event.shiftKey) picks.range(row.path, row.path); else picks.toggle(row); }
        return true;
      }
      if (event.key === "Escape" && active) { event.preventDefault(); picks.clear(); return true; }
      return false;
    },
    extend(event, from, to) {
      if (!on || !event.shiftKey) return false;
      picks.range(to, from ?? null);
      return true;
    },
    layers: <>
      {chooser && chooser.scope === scope && chooser.items[0] && <FolderPicker verb={chooser.verb} target={chooser.items[0].path} start={host.folder} pending={false} error=""
        many={{ title: `${chooser.verb} ${chosen.length === 1 ? leafName(chosen[0] ?? "") : countItems(chosen.length)}`, paths: chosen }}
        onPick={pickFolder} onClose={() => setChooser(undefined)} />}
      {renaming && renaming.scope === scope && <RenameSheet items={renaming.items} onRename={rename} onClose={() => setRenaming(undefined)} />}
    </>,
  };
}

/** The tick box of a row. The row is the control: a press here picks it, and `aria-selected` says whether it is picked. */
export function PickBox({ picked }: { picked: boolean }) {
  return <span class="pick-box" data-pick-box="" data-picked={picked ? "" : undefined} aria-hidden="true"><i>{picked && <Icon name="check" size={11} />}</i></span>;
}
