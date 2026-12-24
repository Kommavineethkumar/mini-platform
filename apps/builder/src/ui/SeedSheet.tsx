// Make an app from this, when what came is a table (core/seedSheet.ts): Start opens on the card a spreadsheet gets (SheetStep.tsx), filled
// with that table. No model takes part. The card and its code load with the first table; Start's own first frame has none of it.
import { useEffect, useState } from "preact/hooks";
import { Skeleton } from "@mini/kit";
import { type AppSeed, senderOf } from "../core/seed";
import type { SheetPlan, SheetRows } from "../core/fromSheet";
import "./SheetStart.css";

export interface SeedSheetProps {
  seed: AppSeed;
  app: string;
  appName?: string;
  /** Makes the app of a plan and puts these rows beside it. It rejects with a sentence when that did not work. */
  onMake: (plan: SheetPlan, rows: SheetRows) => Promise<void>;
  /** The box, with words to start from. Absent: there is no model to read them. */
  onDescribe?: () => void;
  onClose: () => void;
  /** It could not be shown as a table: the way it was before stays. */
  onFail: () => void;
}

export function SeedSheet({ seed, app, appName, onMake, onDescribe, onClose, onFail }: SeedSheetProps) {
  const [ready, setReady] = useState<{ Step: typeof import("./SheetStep").SheetStep; plan: SheetPlan } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import("./SheetStep"), import("../core/seedSheet")]).then(([{ SheetStep }, { planSeed }]) => {
      if (live && seed.sheet) setReady({ Step: SheetStep, plan: planSeed(seed.title, seed.sheet) });
    }).catch(() => { if (live) onFail(); });
    return () => { live = false; };
  }, []);
  // Builder may still be coming on screen when the card is there, and takes no focus until it is: the button has it then.
  useEffect(() => {
    if (!ready) return;
    const take = () => { if (!document.activeElement || document.activeElement === document.body) document.querySelector<HTMLElement>(".bd-sheet-acts .btn")?.focus({ preventScroll: true }); };
    addEventListener("focus", take, { once: true });
    return () => removeEventListener("focus", take);
  }, [ready]);
  if (!ready) return <div class="bd-ready" role="status" aria-label="Reading your table"><Skeleton height={32} /><Skeleton height={180} /></div>;
  const none = { name: "", rows: [], at: [] };
  return (
    <ready.Step file={seed.title} book={{ names: [""], sheet: async () => none }} first={none} onMake={onMake} onClose={onClose}
      handed={{ plan: ready.plan, from: senderOf(app, appName).name, ...(onDescribe ? { onDescribe } : {}) }} />
  );
}
