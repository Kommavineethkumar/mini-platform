// Under your own check-in in a project: who has seen it. The newest few say it at once; an older one is asked for by a press, so a
// long list of check-ins is not a long list of reads.
import { useState } from "preact/hooks";
import { LinkButton } from "@mini/kit";
import { isMissingRoute } from "../portal";
import { useResource } from "../kitx";
import { useSession } from "../session";
import { readSeenBy, seenWords } from "../seenBy";

/** Your own check-ins that say who has seen them without being asked. */
export const SEEN_AT_ONCE = 3;

export function SeenByLine({ update, atOnce }: { update: string; atOnce: boolean }) {
  const { account } = useSession();
  const [asked, setAsked] = useState(atOnce);
  const [open, setOpen] = useState(false);
  const seen = useResource(() => readSeenBy(account, update), [account, update], !asked, []);
  if (!asked) return <LinkButton tone="muted" underline="always" onClick={() => setAsked(true)}>Who has seen this</LinkButton>;
  if (seen.error && !seen.data) {
    // An older portal keeps no views: there is nothing to say, and nothing to try again.
    return isMissingRoute(seen.error) ? null : <span class="muted" role="status" style={{ fontSize: "var(--fs-meta)" }}>Could not check who has seen this. <LinkButton size="inline" onClick={() => void seen.reload()}>Try again</LinkButton></span>;
  }
  if (!seen.data) return <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>Checking who has seen this…</span>;
  const { names } = seen.data, words = seenWords(seen.data);
  if (!names || names.length < 3) return <span class="muted" style={{ fontSize: "var(--fs-meta)" }}>{words}</span>;
  return (
    <div>
      <LinkButton tone="muted" underline="always" expanded={open} onClick={() => setOpen(!open)}>{words}</LinkButton>
      {open && <div class="muted" style={{ fontSize: "var(--fs-meta)", overflowWrap: "anywhere" }}>{names.join(", ")}</div>}
    </div>
  );
}
