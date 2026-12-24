// The quiet Update all in the launcher's foot (the Library's Updates tab has its own). There only while an update can go in without
// a review; it names what waits for one, and says how it went.
import { useLayoutEffect } from "preact/hooks";
import { Button } from "@mini/kit";
import { announce } from "../../state/announce";
import { toast } from "../../state/store";
import { showsUpdate, type UpdateOffer } from "../../state/updatesModel";
import { updateAllPlan, waitingLine } from "./installSteps";
import { updateAll, updatingAll } from "./updateAll";

export function UpdateAllButton({ offers, mayStart, onDone, onGone, class: cls }: {
  offers: readonly UpdateOffer[]; mayStart?: (o: UpdateOffer) => boolean; onDone?: () => void;
  /** The button went with the last update: the place around it gives the keyboard somewhere to be. */
  onGone?: () => void; class?: string;
}) {
  const plan = updateAllPlan(offers.filter(showsUpdate).map((o) => ({ ...o, permissionsAdded: o.added })));
  const run = updatingAll();
  const shown = plan.now.length > 0 || !!run;
  useLayoutEffect(() => (shown ? () => queueMicrotask(() => onGone?.()) : undefined), [shown]);
  if (!shown) return null;
  const n = plan.now.length;
  const only = n === 1 ? plan.now[0]?.name : undefined;
  const waits = waitingLine(plan.review);
  const start = async () => {
    if (run) return;
    announce(`Updating ${only ?? `${n} apps`}`);
    const s = await updateAll(plan.now, mayStart);
    if (!s) return;
    // Short: a toast shows two lines.
    const left = plan.review.length > 1 ? `${plan.review.length} updates need your review.` : plan.review[0] ? `${plan.review[0].name} needs your review.` : "";
    toast(`${s.text} ${left}`.trim(), { icon: s.error ? "warn" : "check" });
    onDone?.();
  };
  // It stays pressable by name while it works, so the keyboard does not lose its place; a press then does nothing.
  return (
    <Button size="sm" kind="ghost" class={cls} busy={!!run} title={run ? undefined : [only ? undefined : "Updates one app after the other.", waits].filter(Boolean).join(" ") || undefined} onClick={() => void start()}>
      {run ? `Updating ${run.at} of ${run.of}…` : only ? `Update ${only}` : `Update all ${n}`}
    </Button>
  );
}
