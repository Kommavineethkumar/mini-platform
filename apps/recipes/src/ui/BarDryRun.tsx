// "The bar knows the pane", a dry run in the Recipes pane (CONTRACT § 5, "A dry run in the pane"): while the command bar is
// open over Recipes and the person arrows onto running a recipe, running a routine now, or pausing or resuming a routine,
// what it would do is drawn in the pane before anything runs: the recipe's card or the routine's row is outlined, and a
// strip along the bottom of the pane (the bar covers the top) lists each step and whether it would run, then what the agent
// part and the schedule would do. Only drawn: nothing here can be pressed, nothing is read, written or stored, and the
// drawing goes when the shell says so (the row moved, the bar closed, or the action is about to run).
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { dryCaption, dryDetail, dryTarget, dryUndo, recipesDryRun, type DryAsk, type DryStep, type RecipesDryContext, type RecipesDryRun } from "../barPreview";

/** The part of `mini.bar` Recipes uses; absent with an older SDK or outside Mini, and then nothing is drawn. */
export interface BarLike { onPreview?: (h: (req: DryAsk) => { label?: string; end: () => void } | null) => () => void }

/** A dry run being drawn, and the card or row it touches. */
export interface DrawnDryRun { run: RecipesDryRun; target: { recipe?: string; routine?: string } | null }

/** The dry run to draw now, worked out from what the view holds when the shell asks (`read` gives it). */
export function useBarDryRun(read: () => RecipesDryContext, bar: BarLike | undefined = (mini as { bar?: BarLike }).bar): DrawnDryRun | null {
  const [drawn, setDrawn] = useState<DrawnDryRun | null>(null);
  const held = useRef(read);
  held.current = read;
  useEffect(() => {
    if (!bar?.onPreview) return;
    const off = bar.onPreview((req) => {
      const r = recipesDryRun(req, held.current());
      if (!r) return null;
      const mine: DrawnDryRun = { run: r.run, target: dryTarget(req, r.run) };
      setDrawn(mine);
      return { label: r.label, end: () => setDrawn((cur) => (cur === mine ? null : cur)) };
    });
    return () => { off(); setDrawn(null); };
  }, [bar]);
  return drawn;
}

const FATE_WORD: Record<DryStep["fate"], string> = {
  runs: "Runs", unknown: "Can't tell", notAllowed: "Skipped", missing: "Stops", without: "Left out", mode: "Skipped", asks: "Skipped", after: "Not reached",
};

/** The strip along the bottom of the pane: what would happen, each step's fate, then the agent part or the schedule. */
export function BarDryRunView({ run }: { run: RecipesDryRun }) {
  const steps = run.kind === "run" || run.kind === "routineRun" ? run.steps : [];
  const more = run.kind === "run" || run.kind === "routineRun" ? run.more : 0;
  return (
    <div class="bar-dry" data-dry={run.kind}>
      <div class="bar-dry-cap"><span class="bar-dry-tag">Test run</span><span class="bar-dry-what">{dryCaption(run)}. Nothing has run yet.</span></div>
      {steps.length > 0 && (
        <ol class="bar-dry-steps" aria-label="Steps">
          {steps.map((s, i) => (
            <li key={i} data-fate={s.fate}><span class="bar-dry-fate">{FATE_WORD[s.fate]}</span><span class="bar-dry-step">{s.name}: {s.why}</span></li>
          ))}
          {more > 0 && <li class="bar-dry-more">and {more} more {more === 1 ? "step" : "steps"}</li>}
        </ol>
      )}
      {dryDetail(run).map((line, i) => <div class="bar-dry-sub" key={i}>{line}</div>)}
      {dryUndo(run) && <div class="bar-dry-sub bar-dry-undo">{dryUndo(run)}</div>}
    </div>
  );
}
