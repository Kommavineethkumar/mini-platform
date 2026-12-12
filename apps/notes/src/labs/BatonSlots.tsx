// Baton (labs): where the editor shows it. The strip under the toolbar (who holds the pen, how many edits wait) and the
// review of the held edits above the note's text. Wiring: labs/useBaton.ts; the views themselves: src/BatonPanel.tsx.
import { BatonReview, BatonStrip } from "../BatonPanel";
import type { Baton } from "./useBaton";

export function BatonStripSlot({ baton: { batonShown, holder, held, batonReview, setBatonReview, batonHand, batonTakeBack } }: { baton: Baton }) {
  if (!batonShown) return null;
  return <BatonStrip holder={holder} waiting={held.length} open={batonReview} onHand={() => void batonHand()} onTakeBack={batonTakeBack} onReview={() => setBatonReview((o) => !o)} />;
}

export function BatonReviewSlot({ baton: { batonShown, batonReview, setBatonReview, batonItems, batonUndo, batonTake, batonDrop, batonTakeAll, currentBatonBatch, batonUndoTake }, draft }: { baton: Baton; draft: string }) {
  if (!(batonShown && batonReview && batonItems.length > 0)) return null;
  return (
    <BatonReview items={batonItems} canUndo={!!batonUndo && batonUndo.after === draft}
      onTake={(item) => batonTake(item, "Took the Agent's edit.")} onUseTheirs={(item) => batonTake(item, "Used the Agent's lines there.")}
      onDrop={(id) => batonDrop([id], "Dropped the Agent's edit. It is still in History.")}
      onTakeAll={batonTakeAll} onDropAll={() => {
        if (currentBatonBatch()) batonDrop(batonItems.map((item) => item.id), "Dropped the Agent's edits. They are still in History.");
      }}
      onUndo={batonUndoTake} onClose={() => setBatonReview(false)} />
  );
}
