// Labs: X-ray (browse.html#xray), the row a thread's or a layer's Cut leaves behind: what the press cut, Reload, and
// Undo, which lifts only what that press cut and still holds. After a cut on this site, Cut everywhere widens the same
// sites to every site on a second press (core/xrayCutDone.ts); its Undo puts them back to this site only. Each change
// waits for the person's own press, and nothing reaches the Agent.
import { Button } from "@mini/kit";
import { stepLine, stepUndoTitle, WIDEN_BUTTON, widenTitle, type CutStep } from "../core/xrayCutDone";

/** What Cut everywhere needs, when site information can cut on every site from this tab: the sites cut on every site
 *  that this tab can lift, whether it is private, and the path that widens or narrows a press (xrayCuts.ts
 *  `setEverywhereFromHere`). */
export interface WidenCutting {
  everywhere: readonly string[];
  isPrivate: boolean;
  onEverywhere: (sites: string[], on: boolean) => void;
}

const rowStyle = { display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-2)", fontSize: "var(--fs-sm)" };

/** `undoable` is `stepUndoable(step, ...)`: the row shows only while it holds something. `onStep` hears the next step, or
 *  null once Undo lifted the last of it. */
export function XrayCutDone({ cls, pad = false, step, undoable, page, widen, onCut, onReload, onStep }: { cls: string; pad?: boolean; step: CutStep; undoable: string[]; page: string; widen?: WidenCutting; onCut: (sites: string[], on: boolean) => void; onReload: () => void; onStep: (next: CutStep | null) => void }) {
  if (!undoable.length) return null;
  const canWiden = !!widen && !step.everywhere;
  const undo = () => {
    if (step.everywhere && widen) { widen.onEverywhere(undoable, false); onStep({ sites: undoable, everywhere: false }); return; }
    onCut(undoable, false);
    onStep(null);
  };
  return (
    <div class={cls} style={{ ...rowStyle, flexWrap: "wrap", gap: "var(--sp-05) var(--sp-2)", paddingTop: pad ? "var(--sp-1)" : undefined }}>
      <span style={{ minWidth: 0 }}>{stepLine(step, undoable.length, page, widen?.isPrivate ?? false)}</span>
      <span class="xray-acts" style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)", marginInlineStart: "auto" }}>
        <Button size="sm" kind="ghost" title="Reload this page" onClick={onReload}>Reload</Button>
        {canWiden && widen && <Button size="sm" kind="ghost" title={widenTitle(undoable, page, widen.isPrivate)} onClick={() => { widen.onEverywhere(undoable, true); onStep({ sites: undoable, everywhere: true }); }}>{WIDEN_BUTTON}</Button>}
        <Button size="sm" kind="ghost" title={stepUndoTitle(step, undoable, page)} onClick={undo}>Undo</Button>
      </span>
    </div>
  );
}
