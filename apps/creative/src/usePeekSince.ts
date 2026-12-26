// Since you last looked (Trail, Labs; peekSince.ts has the rule): what the sketch in a review session marks for this person.
// The open sketch counts as seen once it has been in view for a moment (SEEN_AFTER_MS with the page and Mini's frame both
// shown), or when the person presses "Seen". The marks shown stay until the person presses "Seen", comes back, or Builder
// sends a new screen (then they are measured from what was last seen), so they never vanish while someone is reading them.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ScreenWords } from "./model";
import { lastLooked, markLooked, SEEN_AFTER_MS, sinceLooked, type SinceLooked } from "./peekSince";

export function usePeekSince(session: string, screen: ScreenWords | null, open: boolean): SinceLooked & { seen: () => void } {
  // The screen by its words, so a new card in the session (a new `entries`) does not restart anything.
  const sig = screen ? JSON.stringify(screen) : "";
  const now = useMemo<ScreenWords | null>(() => (sig ? (JSON.parse(sig) as ScreenWords) : null), [sig]);
  const [base, setBase] = useState(() => lastLooked(session));
  useEffect(() => { setBase(lastLooked(session)); }, [session, sig]);
  const [frameShown, setFrameShown] = useState(() => { try { return mini.visible !== false; } catch { return true; } });
  useEffect(() => { try { return mini.on("visibility", (v: boolean) => setFrameShown(v !== false)); } catch { return undefined; } }, []);
  useEffect(() => {
    if (!open || !now || !frameShown) return undefined;
    const kept = lastLooked(session);
    if (kept && JSON.stringify(kept) === sig) return undefined;
    let t: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(t); t = undefined;
      if (document.visibilityState !== "hidden") t = setTimeout(() => markLooked(session, now), SEEN_AFTER_MS);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { clearTimeout(t); document.removeEventListener("visibilitychange", arm); };
  }, [open, now, sig, session, frameShown]);
  const since = useMemo(() => (now ? sinceLooked(base, now) : { parts: [], gone: [], count: 0 }), [base, now]);
  const seen = () => { if (now) { markLooked(session, now); setBase(now); } };
  return { ...since, seen };
}
