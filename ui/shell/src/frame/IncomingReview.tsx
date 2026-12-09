// The permission review for an install that started outside this window (`mini app install` in a terminal, CONTRACT § 7
// `install.review`). The same dialog the Library uses; confirming answers the host's review, so the CLI call returns.
import { useState } from "preact/hooks";
import { normalizeReview } from "../api/client";
import { ReviewDialog, useReviewConfirmation } from "../pages/library/InstallFlow";
import { reviewLines, type ReviewLine } from "../pages/library/logic";
import { appById, closeIncomingReview, contexts, incomingReviews, toast } from "../state/store";
import { refreshUpdates } from "../state/updates";

export function IncomingReview({ id }: { id: string }) {
  const pending = incomingReviews.value.find((p) => p.id === id);
  const review = pending ? normalizeReview(pending.raw) : undefined;
  const [lines, setLines] = useState<ReviewLine[] | undefined>();
  const confirmation = useReviewConfirmation(review?.reviewId, !!review?.update, () => {
    toast(`${review?.app.name} installed`);
    closeIncomingReview(id, true);
  });
  const check = () => { closeIncomingReview(id, true); void refreshUpdates(); };
  if (!pending || !review) return null;
  const shown = lines ?? reviewLines(review);
  return (
    <ReviewDialog target={{ source: {}, name: review.app.name, appId: review.app.id, icon: review.app.icon, category: review.app.category }}
      review={review} lines={shown} tree={contexts.value ?? undefined} updating={!!review.update} busy={confirmation.busy} error={confirmation.error}
      onChange={setLines} onConfirm={confirmation.confirm} onCheckUpdates={confirmation.stale ? check : undefined} onClose={() => closeIncomingReview(id, confirmation.stale)}
      previous={review.update ? appById.value.get(review.app.id)?.manifest.capabilities?.map((c) => c.id) : undefined} />
  );
}
