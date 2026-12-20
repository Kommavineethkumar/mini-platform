// The review for an update that adds permissions (AK6): the added lines are marked, and nothing installs until the person accepts.
import { useState } from "preact/hooks";
import { ReviewDialog, useReviewConfirmation } from "../pages/library/InstallFlow";
import { reviewLines, type ReviewLine } from "../pages/library/logic";
import { keepCurrentText } from "../pages/common/touchMap";
import { appById, contexts, toast } from "../state/store";
import { finishUpdateReview, updateReview } from "../state/updates";

export function UpdateReview() {
  const cur = updateReview.value;
  // A replacement review starts with its own choices, even if the outer overlay stays open.
  return cur ? <CurrentUpdateReview key={cur.review.reviewId} cur={cur} /> : null;
}

function CurrentUpdateReview({ cur }: { cur: NonNullable<typeof updateReview.value> }) {
  const [lines, setLines] = useState<ReviewLine[] | undefined>();
  const confirmation = useReviewConfirmation(cur?.review.reviewId, true, (app) => {
    setLines(undefined);
    finishUpdateReview(cur.review.reviewId, app.version);
  });
  const close = () => { setLines(undefined); finishUpdateReview(cur.review.reviewId); };
  const { review } = cur;
  const shown = lines ?? reviewLines(review);
  // "Keep current" (LIB-09): the offer came from Updates and stays there, so say what was left as it was.
  const keep = () => { toast(keepCurrentText(review.update?.from, review.app.version, true)); close(); };
  const installed = appById.value.get(cur.appId);
  return (
    <ReviewDialog target={{ source: {}, name: review.app.name, appId: review.app.id, icon: review.app.icon, category: review.app.category, updating: { version: review.update?.from ?? "" } as never }}
      review={review} lines={shown} tree={contexts.value ?? undefined} updating busy={confirmation.busy} error={confirmation.error}
      onChange={setLines} onConfirm={confirmation.confirm} onCheckUpdates={confirmation.stale ? close : undefined} onClose={close}
      previous={installed?.manifest.capabilities?.map((c) => c.id)} onKeep={keep} />
  );
}
