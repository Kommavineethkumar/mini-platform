// The review for an update that adds permissions (AK6): the added lines are marked, and nothing installs until the person accepts.
import { useState } from "preact/hooks";
import { api } from "../api/client";
import { ReviewDialog } from "../pages/library/InstallFlow";
import { acceptedIds, reviewLines, type ReviewLine } from "../pages/library/logic";
import { useAction } from "../pages/common/hooks";
import { contexts } from "../state/store";
import { finishUpdateReview, updateReview } from "../state/updates";

export function UpdateReview() {
  const cur = updateReview.value;
  const [lines, setLines] = useState<ReviewLine[] | undefined>();
  const act = useAction();
  if (!cur) return null;
  const { review } = cur;
  const shown = lines ?? reviewLines(review);
  const confirm = (l: ReviewLine[]) => act.run(async () => {
    await api.confirmInstall(review.reviewId, acceptedIds(l));
    setLines(undefined);
    finishUpdateReview(true, review.app.name);
  });
  return (
    <ReviewDialog target={{ source: {}, name: review.app.name, appId: review.app.id, icon: review.app.icon, category: review.app.category, updating: { version: review.update?.from ?? "" } as never }}
      review={review} lines={shown} tree={contexts.value ?? undefined} updating busy={act.busy} error={act.error}
      onChange={setLines} onConfirm={confirm} onClose={() => { setLines(undefined); finishUpdateReview(false); }} />
  );
}
