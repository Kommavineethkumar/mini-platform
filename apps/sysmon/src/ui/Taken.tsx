// The one banner System Monitor shows while it may not see Mini's resource use (accessTaken.ts): what stopped, what the
// numbers still on screen are, and Open in Library to its own page there. It only shows; it never asks for access.
import { Banner, Button } from "@mini/kit";
import { takenBanner } from "../accessTaken";
import { clock } from "../core/format";
import type { Live } from "../live";

export function TakenNote({ live, compact = false, openLibrary }: { live: Live; compact?: boolean; openLibrary?: () => void }) {
  if (!live.taken) return null;
  const b = takenBanner(live.taken, live.snap ? clock(live.snap.t) : null, live.lookedAt === null ? null : clock(live.lookedAt), compact);
  return (
    <Banner class="access-taken" tone="warn" role="status" icon="lock" title={`${b.title}.`} attrs={{ "data-access-taken": live.taken }}
      action={openLibrary ? <Button size="sm" onClick={openLibrary}>Open in Library</Button> : undefined}>
      {b.body}
    </Banner>
  );
}
