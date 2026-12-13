// The one banner the Reader shows while it may not read the workspace folder (accessTaken.ts): what stopped, what stays on
// screen, a PDF opened meanwhile that was not read, and Open in Library to its own page there. It only shows; it never asks
// for access.
import { Banner, Button } from "@mini/kit";
import { takenBanner, type OnScreen, type Taken } from "./accessTaken";

export function TakenNote({ taken, shown, heldName, now = Date.now(), openLibrary }: {
  taken: Taken | null; shown: OnScreen; heldName?: string | null; now?: number; openLibrary: () => void;
}) {
  if (!taken) return null;
  const b = takenBanner(taken, shown, now, heldName);
  return (
    <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${b.title}.`} attrs={{ "data-access-taken": taken.by }}
      action={<Button size="sm" onClick={openLibrary}>Open in Library</Button>}>
      {b.body}
      {b.held && <span class="access-held"> {b.held}</span>}
    </Banner>
  );
}
