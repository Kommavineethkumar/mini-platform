// Pick several files (Labs, `labsPick`): App hands this what the list shows and the guards it already keeps; it answers with
// what the rows, the keyboard and the foot of the list need. With the switch off every answer is "not mine" and nothing is drawn.
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { api, explain } from "../api";
import { FolderPicker } from "../FolderPicker";
import { tellMoved } from "../kinMoved";
import { useLabSwitch } from "../labSwitch";
import { countItems, failedWords, resultWords, runJob, undoJob, type JobItem, type JobKind, type JobResult, type JobSteps, type JobWatch } from "./job";
import { topMost, type NamePlan, type PickedItem } from "./names";
import { JobLine, JobProgress, PickBar, type Running } from "./PickFoot";
import { RenameSheet } from "./RenameSheet";
import { leafName, usePicks, type PickRow } from "./usePicks";
import "./pick.css";

export const PICK_KEY = "labsPick";
/** The Undo of a finished job is offered this long, as Mini's bar does for one step. */
export const UNDO_MS = 10 * 60 * 1000;

export interface PickHost {
  folder: string;
  workspace: string | undefined;
  /** Anything else that makes this another list: the filter and the search. */
  view: string;
  shown: readonly PickRow[];
  /** No other change is running and this render still shows what is open. */
  available: () => boolean;
  /** One change at a time, with the current workspace held to; the same one a single move uses. */
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>;
  holdsDraft: (path: string) => boolean;
  /** True while the open file at or under `path` is being saved. */
  saving: (path: string) => boolean;
  /** Ask before unsaved edits are dropped, then go on. */
  guard: (action: () => void) => void;
  /** The view moves off `from`, to `to` or nowhere. */
  follow: (from: string, to: string | null) => void;
  /** Read the folder on screen again, and what else a job changed. */
  finished: () => void;
  refuse: (words: string) => void;
  copy: (text: string) => Promise<boolean>;
  focusList: () => void;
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
}

const steps: JobSteps = { move: api.move, copy: api.copy, rename: api.rename, trash: api.trashItem, restore: api.restoreTrash };

export function usePicking(host: PickHost): Picking {
  const on = useLabSwitch(PICK_KEY);
  const scope = JSON.stringify([host.workspace, host.folder, host.view]);
  const picks = usePicks(on, scope, host.shown, host.refuse);
  const now = useRef(host);
  now.current = host;
  const onNow = useRef(on);
  onNow.current = on;
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const [running, paintRunning] = useState<Running>();
  const stop = useRef(false);
  const [result, setResult] = useState<JobResult>();
  const [chooser, setChooser] = useState<{ verb: "Move" | "Copy"; items: PickRow[]; scope: string }>();
  const [renaming, setRenaming] = useState<{ items: PickedItem[]; scope: string }>();
  // What was chosen belongs to the list it was chosen in, and a job's line to its workspace.
  useEffect(() => { setChooser(undefined); setRenaming(undefined); }, [scope, on]);
  useEffect(() => { setResult(undefined); }, [host.workspace]);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(undefined), UNDO_MS);
    return () => clearTimeout(timer);
  }, [result]);

  const work = (kind: JobKind, total: number, undo: boolean, job: (watch: JobWatch) => Promise<JobResult>) => void now.current.run(async (current) => {
    stop.current = false;
    setChooser(undefined); setRenaming(undefined); setResult(undefined);
    picks.clear();
    paintRunning({ kind, undo, finished: 0, total, stopping: false });
    now.current.focusList();
    try {
      const out = await job({
        go: () => !stop.current && live.current && current(),
        progress: (finished) => { if (live.current) paintRunning((r) => r && { ...r, finished }); },
        moved: (from, to) => {
          if (!current()) return;
          if (to !== null) tellMoved(from, to);
          now.current.follow(from, to);
        },
        // Edits begun while the job runs are never left without their file.
        hold: (path) => now.current.saving(path) ? "It is being saved. Try again in a moment."
          : (undo ? kind === "copy" : kind === "trash") && now.current.holdsDraft(path) ? "It has unsaved edits." : undefined,
        words: explain,
      });
      if (!live.current) return;
      if (current() && onNow.current) setResult(out);
      else mini.ui.toast(resultWords(out));
      if (current()) now.current.finished();
    } finally { if (live.current) paintRunning(undefined); }
  });
  const start = (kind: JobKind, items: JobItem[], folder?: string) => {
    if (!items.length || !host.available()) return;
    const go = () => work(kind, items.length, false, (watch) => runJob(kind, items, folder, steps, watch));
    // Unsaved edits are asked about before their file is moved or trashed, as for one file. A rename and a copy keep them.
    if ((kind === "move" || kind === "trash") && items.some((item) => host.holdsDraft(item.path))) { setChooser(undefined); host.guard(go); } else go();
  };
  const undo = () => {
    const job = result;
    if (!job || job.undo || !host.available()) return;
    const go = () => work(job.kind, job.done.length, true, (watch) => undoJob(job, steps, watch));
    if (job.done.some((d) => d.to && host.holdsDraft(d.to))) host.guard(go); else go();
  };
  const choose = (verb: "Move" | "Copy") => { if (host.available()) setChooser({ verb, items: topMost(picks.picked), scope }); };
  const pickFolder = (folder: string) => {
    if (!chooser || chooser.scope !== scope) { setChooser(undefined); return; }
    start(chooser.verb === "Move" ? "move" : "copy", chooser.items.map(({ path }) => ({ path })), folder);
  };
  const rename = (plans: NamePlan[]) => {
    if (!renaming || renaming.scope !== scope) { setRenaming(undefined); return; }
    start("rename", plans.map((plan) => ({ path: plan.path, name: plan.next })));
  };
  const copyNames = () => {
    const names = picks.picked.map((row) => leafName(row.path));
    void now.current.copy(names.join("\n")).then((ok) => {
      if (ok) mini.ui.toast(names.length === 1 ? "Copied the name" : `Copied ${names.length} names`);
      else mini.ui.toastError("Files could not copy the names.");
    });
  };
  const clear = () => { picks.clear(); host.focusList(); };
  const chosen = useMemo(() => chooser?.items.map((row) => row.path) ?? [], [chooser]);
  const active = picks.picked.length > 0;
  const busy = !!running;

  const foot = (summary: ComponentChildren) => {
    if (!on && !running) return summary;
    const state = running ? <JobProgress job={running} onStop={() => { stop.current = true; paintRunning((r) => r && { ...r, stopping: true }); }} />
      : active ? <PickBar picks={picks} busy={busy} onMove={() => choose("Move")} onCopy={() => choose("Copy")}
        onRename={() => { if (host.available()) setRenaming({ items: picks.picked.map((row) => ({ path: row.path, name: leafName(row.path), kind: row.kind })), scope }); }}
        onTrash={() => start("trash", topMost(picks.picked).map(({ path }) => ({ path })))} onCopyNames={copyNames} onClear={clear} />
      : summary;
    // Said once per change: how many are picked, that a job began, and how it ended. Its steps are the progress bar's to say.
    const said = running ? "" : active ? `${countItems(picks.picked.length)} picked. ${picks.note}` : result ? resultWords(result) + (result.failed.length ? ` ${failedWords(result)}.` : "") : "";
    return <>
      <span class="sr-only" role="status">{said}</span>
      {result && !running && <JobLine job={result} busy={busy} onUndo={undo} onDismiss={() => { setResult(undefined); host.focusList(); }} />}
      {state}
    </>;
  };

  return {
    on, active, foot,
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
      if (!on || !(event.currentTarget instanceof Element) || event.currentTarget.getAttribute("role") !== "listbox" || event.isComposing || event.altKey) return false;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.shiftKey && event.key.toLowerCase() === "a") { event.preventDefault(); picks.all(); return true; }
      if (mod) return false;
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
