// The one quiet line over a note's text when something is saved but a teammate was not told about it (useNotices.ts).
import { Banner, Button } from "@mini/kit";
import type { Missed } from "./useNotices";

export function MissedNotice({ missed }: { missed: Missed | null }) {
  if (!missed) return null;
  return (
    <Banner class="missed-notice" tone="warn" layout="bleed" role="status" onDismiss={missed.dismiss}
      action={missed.retry && <Button size="sm" onClick={missed.retry}>Try again</Button>}>{missed.text}</Banner>
  );
}
