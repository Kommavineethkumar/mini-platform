// The one banner Moldable shows while it may not read the workspace folder (accessTaken.ts): what stopped, what stays, and
// Open in Library to its own page there. It only shows; it never asks for access.
import { Banner, Button } from "@mini/kit";
import { takenBanner, type Taken } from "../accessTaken";

export function TakenNote({ taken, now = Date.now(), openLibrary }: { taken: Taken | null; now?: number; openLibrary: () => void }) {
  if (!taken) return null;
  const b = takenBanner(taken, now);
  return (
    <Banner class="mo-taken" tone="warn" role="status" icon="lock" title={`${b.title}.`} attrs={{ "data-access-taken": taken.by }}
      action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
      {b.body}
    </Banner>
  );
}
