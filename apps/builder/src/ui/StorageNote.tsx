import { Banner, BusyButton } from "@mini/kit";
import { useState } from "preact/hooks";

/** The host's reason as a sentence of its own: "quota exceeded" → "Quota exceeded." */
const asSentence = (s: string) => {
  const t = s.trim();
  return t && `${t.charAt(0).toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? "" : "."}`;
};

/**
 * Builder's storage did not take or give back the person's work: what that means for it, why, and a way to try again. It goes
 * by itself once storage works again, which the next change also finds out.
 */
export function StorageNote({ error, unsaved, onRetry }: { error: string; /** Something is only in this window; else the apps could not be read. */ unsaved: boolean; onRetry: () => Promise<void> }) {
  const [trying, setTrying] = useState(false);
  // Still here after a try: it did not help, and that is said.
  const [tried, setTried] = useState(false);
  const again = async () => {
    setTrying(true);
    try { await onRetry(); } finally { setTrying(false); setTried(true); }
  };
  const title = unsaved
    ? `Your latest changes ${tried ? "still aren't" : "aren't"} saved.`
    : `Builder ${tried ? "still can't" : "can't"} read your apps right now.`;
  return (
    <Banner tone="warn" role="status" title={title} action={<BusyButton size="sm" busy={trying} busyLabel="Trying…" onClick={() => { void again(); }}>Try again</BusyButton>}>
      {asSentence(error)} {unsaved ? "Keep Builder open so you don't lose them." : "Nothing was deleted."}
    </Banner>
  );
}
