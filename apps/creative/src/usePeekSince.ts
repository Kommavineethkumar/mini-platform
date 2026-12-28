// Since you last looked (Trail, Labs; peekSince.ts has the rule): what the sketch in a review session marks for this person.
// The open sketch counts as seen once it has been in view for a moment (SEEN_AFTER_MS with the page and Mini's frame both
// shown), or when the person presses "Seen". The marks shown stay until the person presses "Seen", comes back, or Builder
// sends a new screen (then they are measured from what was last seen), so they never vanish while someone is reading them.
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ScreenWords } from "./model";
import { lastLooked, markLooked, SEEN_AFTER_MS, sinceLooked, type SinceLooked } from "./peekSince";

const frameIsShown = (): boolean => { try { return mini.visible !== false && document.visibilityState !== "hidden"; } catch { return false; } };

export function usePeekSince(session: string, screen: ScreenWords | null, open: boolean, isCurrentLab: () => boolean): SinceLooked & { seen: () => void } {
  // The screen by its words, so a new card in the session (a new entries list) does not restart anything.
  const sig = screen ? JSON.stringify(screen) : "";
  const owner = useMemo(() => {
    const now = sig ? JSON.parse(sig) as ScreenWords : null;
    // Never show the previous session's (or previous screen's) comparison for a render, and don't read it with the Lab off.
    return { session, sig, now, base: now && isCurrentLab() ? lastLooked(session) : null };
  }, [session, sig, isCurrentLab]);
  const [cleared, setCleared] = useState<{ owner: typeof owner; now: ScreenWords } | null>(null);
  const live = useRef<typeof owner | null>(null);
  useLayoutEffect(() => {
    live.current = owner;
    setCleared(null);
    return () => { if (live.current === owner) live.current = null; };
  }, [owner]);
  const [frame, setFrame] = useState(() => ({ shown: frameIsShown() }));
  const frameNow = useRef(frame);
  useLayoutEffect(() => {
    const apply = (shown: boolean) => {
      if (frameNow.current.shown === shown) return;
      const visit = { shown };
      frameNow.current = visit; // Even an observed hidden→shown pair in one render retires the old dwell.
      setFrame(visit);
    };
    const documentChanged = () => apply(frameIsShown());
    let off: (() => void) | undefined;
    try { off = mini.on("visibility", (v: boolean) => apply(v !== false && document.visibilityState !== "hidden")); } catch { /* not hosted */ }
    document.addEventListener("visibilitychange", documentChanged);
    documentChanged();
    return () => { off?.(); document.removeEventListener("visibilitychange", documentChanged); };
  }, []);
  const visible = useCallback(() => frame.shown && frameNow.current === frame && frameIsShown(), [frame]);
  const owns = useCallback(() => live.current === owner && isCurrentLab(), [owner, isCurrentLab]);

  useLayoutEffect(() => {
    if (!open || !owner.now || !owns() || !visible()) return undefined;
    const now = owner.now;
    const kept = lastLooked(owner.session);
    if (kept && JSON.stringify(kept) === owner.sig) return undefined;
    let retired = false;
    const t = setTimeout(() => {
      if (retired || !owns() || !visible()) return;
      const saved = lastLooked(owner.session);
      if (!saved || JSON.stringify(saved) !== owner.sig) markLooked(owner.session, now);
    }, SEEN_AFTER_MS);
    return () => { retired = true; clearTimeout(t); };
  }, [open, owner, owns, visible]);

  const base = cleared?.owner === owner ? cleared.now : owner.base;
  const since = useMemo(() => (owner.now ? sinceLooked(base, owner.now) : { parts: [], gone: [], count: 0 }), [base, owner]);
  const seen = () => {
    if (owner.now && owns() && visible()) {
      markLooked(owner.session, owner.now);
      setCleared({ owner, now: owner.now });
    }
  };
  return { ...since, seen };
}
