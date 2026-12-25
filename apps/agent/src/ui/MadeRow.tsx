// What a run made, one press away: under a finished answer, a chip for each task, note, event, file and so on that the run made or
// changed (core/madeThings.ts), with its app's icon and its own title. A press opens that very thing in its app. The person's own
// press is the only thing that opens one, and nothing is read from the app before it.
import { AppIcon, Button, Icon } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { madeByStep, madeThings, placeToName, unreadRuns, type MadeThing } from "../core/madeThings";
import type { Run, Step } from "../core/types";
import { fileElsewhere } from "../core/worksIn";
import { openView } from "./common";
import type { Controller, UiState } from "./controller";
import { shownMasked } from "./numbersShown";
import { appIconSrc } from "./stepIcons";

/** Chips under an answer before "+N more". */
export const MADE_CHIPS = 4;
/** The longest title a chip spells out; its tooltip has the whole of it. */
const CHIP_CHARS = 32;

/** Open a thing in its app, in the workspace and project it was made in. A file is its workspace's, whichever project is open. */
export function openMade(c: Pick<Controller, "mini">, t: MadeThing): void {
  const context = t.key.startsWith("file:") ? fileElsewhere({ context: t.place }, undefined, c.mini.context) : placeToName(t.place, c.mini.context);
  // Notes lays out a report or a table that was written for the person, this once, instead of showing its marks.
  const params = t.app === "dev.mini.notes" ? { ...t.params, made: "app" } : t.params;
  openView(c, { app: t.app, view: t.view, slot: "pane", params, ...(context ? { context } : {}) });
}

/** The runs being read, by controller: two parts of one answer that need the same sub-agent's run read it once. */
const reading = new WeakMap<Controller, Set<string>>();
export function readRuns(c: Controller, ids: readonly string[]): void {
  if (typeof c.loadRun !== "function") return;
  const now = reading.get(c) ?? new Set<string>();
  reading.set(c, now);
  for (const id of ids) {
    if (now.has(id)) continue;
    now.add(id);
    void c.loadRun(id).catch(() => undefined).finally(() => now.delete(id));
  }
}

/** What an ended run made. The sub-agents' runs this view lacks are read once, so what they made is listed too. */
export function useMade(c: Controller, run: Run, ended: boolean): MadeThing[] {
  const s = c.state as UiState | undefined;
  const runs = s?.runs, actions = s?.actions;
  const unread = useMemo(() => (ended ? unreadRuns(run, runs).join(",") : ""), [ended, run, runs]);
  useEffect(() => {
    if (unread) readRuns(c, unread.split(","));
  }, [c, unread]);
  return useMemo(() => (ended ? madeThings(run, runs, actions) : []), [ended, run, runs, actions]);
}

function MadeChip({ t, c }: { t: MadeThing; c: Controller }) {
  // A card or routing number in a title is masked, as it is in the run's steps; what opens is the thing itself.
  const title = shownMasked(t.title), where = `Open in ${t.appName}`;
  const host = c.init?.hostUrl;
  return (
    <button type="button" class="chip made-chip" title={`${title}\n${where}`} aria-label={`${title}. ${where}`} onClick={() => openMade(c, t)}>
      {host ? <AppIcon src={appIconSrc(host, t.app)} size={14} fallback={t.icon} /> : <Icon name={t.icon} size={14} />}
      <span class="made-chip-t">{title.length > CHIP_CHARS ? `${title.slice(0, CHIP_CHARS - 1).trimEnd()}…` : title}</span>
    </button>
  );
}

/** The chips: four, then "+N more", which shows the rest in place. */
export function MadeChips({ things, c }: { things: readonly MadeThing[]; c: Controller }) {
  const [open, setOpen] = useState(false);
  if (!things.length) return null;
  const more = things.length - MADE_CHIPS;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group of presses, not a form's fieldset
    <div class="chips ag-made" role="group" aria-label="Made or changed">
      <span class="sources-label muted">Made or changed</span>
      {(open ? things : things.slice(0, MADE_CHIPS)).map((t) => <MadeChip key={t.key} t={t} c={c} />)}
      {more > 0 && <button type="button" class="chip sources-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show fewer" : `+${more} more`}</button>}
    </div>
  );
}

/** The keys of what a list of changes made (TogetherCard.tsx): each opens from its own line there, so it gets no chip as well. */
export function useMadeInList(c: Controller, run: Run): ReadonlySet<string> {
  const s = c.state as UiState | undefined;
  const runs = s?.runs, actions = s?.actions;
  return useMemo(() => {
    const ids = new Set(run.steps.flatMap((x) => x.together?.changes.flatMap((y) => (y.state === "made" && y.stepId ? [y.stepId] : [])) ?? []));
    return new Set(run.steps.flatMap((x) => (ids.has(x.id) ? madeByStep(x, run, runs, actions)?.key ?? [] : [])));
  }, [run, runs, actions]);
}

/** "Open in Board" on an opened step that made one thing. A file written by the Editor has that on its diff already. */
export function OpenMade({ step, run, c }: { step: Step; run: Run | undefined; c: Controller }) {
  const s = c.state as UiState | undefined;
  const t = run && madeByStep(step, run, s?.runs, s?.actions);
  if (!t || t.app === "dev.mini.editor") return null;
  return <div><Button size="sm" kind="ghost" icon="popout" title={shownMasked(t.title)} onClick={() => openMade(c, t)}>Open in {t.appName}</Button></div>;
}
