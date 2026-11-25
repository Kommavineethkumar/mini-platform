// What a panel shows when reading its data failed: that it could not load, why, and a way to try again. It stands in
// for the list, so a failed read is never mistaken for an empty one.
import { Button } from "@mini/kit";

export function LoadFailed({ what, reason, onRetry }: { what: string; reason: string; onRetry: () => void }) {
  return (
    <div class="bs-error" role="alert">
      <div>Could not load {what}. {reason}</div>
      <div class="bs-row"><Button size="sm" icon="refresh" onClick={onRetry}>Retry</Button></div>
    </div>
  );
}
