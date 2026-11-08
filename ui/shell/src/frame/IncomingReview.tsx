// The permission review for an install that started outside this window (`mini app install` in a terminal, CONTRACT § 7
// `install.review`). The same dialog the Library uses; confirming answers the host's review, so the CLI call returns.
import { useState } from "preact/hooks";
import { api, normalizeReview } from "../api/client";
import { ReviewDialog } from "../pages/library/InstallFlow";
import { acceptedIds, reviewLines, type ReviewLine } from "../pages/library/logic";
import { useAction } from "../pages/common/hooks";
import { closeIncomingReview, contexts, incomingReviews, toast } from "../state/store";

export function IncomingReview({ id }: { id: string }) {
  const pending = incomingReviews.value.find((p) => p.id === id);
  const review = pending ? normalizeReview(pending.raw) : undefined;
  const [lines, setLines] = useState<ReviewLine[] | undefined>();
  const act = useAction();
  if (!pending || !review) return null;
  const shown = lines ?? reviewLines(review);
  const confirm = (l: ReviewLine[]) => act.run(async () => {
    await api.confirmInstall(review.reviewId, acceptedIds(l));
    toast(`${review.app.name} installed`);
    closeIncomingReview(id, true);
  });
  return (
    <ReviewDialog target={{ source: {}, name: review.app.name, appId: review.app.id, icon: review.app.icon, category: review.app.category }}
      review={review} lines={shown} tree={contexts.value ?? undefined} updating={!!review.update} busy={act.busy} error={act.error}
      onChange={setLines} onConfirm={confirm} onClose={() => closeIncomingReview(id)} />
  );
}
