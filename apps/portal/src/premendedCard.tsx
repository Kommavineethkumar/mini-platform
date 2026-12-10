// Pre-mended's three-part card for the Portal's failed reads (premended.ts has the words and the rules). It draws the kit's
// ErrorCard, so it looks like the shell's own error cards. Two things it does by itself, both only asking the portal again
// for what the page was already showing: once a "slow down" wait is over it asks once (never sooner, and not on coming back
// online), and after "can't reach the portal" it asks once when this computer is back online. Everything else waits for a
// press of its one button.
import { useEffect, useRef, useState } from "preact/hooks";
import { ErrorCard } from "@mini/kit";
import { mini, type PortalError } from "./host";
import { portalFailure, waitWords, type PortalFailureOptions } from "./premended";

/** Open Settings at Accounts (a page; nothing is changed). */
function openAccounts(): void {
  try { mini.ui.openView({ app: "core", view: "settings", params: { section: "accounts" } }); } catch { /* the card's words still say where */ }
}

export function PremendedError({ error, onRetry, read, loadedAt, onOpenAccounts = openAccounts }: {
  error: PortalError;
  onRetry?: () => void;
  read?: boolean;
  loadedAt?: number;
  onOpenAccounts?: () => void;
}) {
  const o: PortalFailureOptions = { read, loadedAt, canRetry: !!onRetry };
  const f = portalFailure(error, o);
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  // One automatic ask per card: a second would only repeat what the first one found.
  const asked = useRef(false);
  const askOnce = () => {
    if (asked.current) return;
    asked.current = true;
    retryRef.current?.();
  };

  // STA-18: count the portal's wait down, then ask once.
  const [left, setLeft] = useState(f.waitMs ?? 0);
  useEffect(() => {
    if (!f.waitMs) return;
    const until = Date.now() + f.waitMs;
    setLeft(f.waitMs);
    let shown: (() => void) | undefined;
    const tick = setInterval(() => {
      const rest = Math.max(0, until - Date.now());
      setLeft(rest);
      if (rest > 0) return;
      clearInterval(tick);
      // A hidden page asks once it is shown again, so nobody is surprised by a reload they could not see.
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        const onShown = () => { if (document.visibilityState !== "hidden") { document.removeEventListener("visibilitychange", onShown); askOnce(); } };
        shown = onShown;
        document.addEventListener("visibilitychange", onShown);
      } else askOnce();
    }, 1000);
    return () => { clearInterval(tick); if (shown) document.removeEventListener("visibilitychange", shown); };
  }, [f.waitMs]);

  // STA-05: back online, ask once.
  useEffect(() => {
    if (!f.againOnline || typeof window === "undefined") return;
    const back = () => askOnce();
    window.addEventListener("online", back);
    return () => window.removeEventListener("online", back);
  }, [f.againOnline]);

  const todo = f.waitMs ? (left > 0 ? `Mini will try again in ${waitWords(left)}.` : "Trying again…") : f.todo;
  const action = f.action === "retry" && onRetry
    ? { label: f.waitMs ? "Try again now" : "Try again", icon: "refresh", onClick: () => { asked.current = true; onRetry(); } }
    : f.action === "accounts" ? { label: "Open Accounts", icon: "gear", onClick: onOpenAccounts }
    : undefined;
  return (
    <ErrorCard
      title={f.title}
      tone={f.tone}
      level={3}
      happened={f.happened}
      safe={f.safe}
      todo={todo}
      action={action}
      details={f.details}
      attrs={{ "data-portal-failure": f.kind, "data-wait": f.waitMs ? String(Math.ceil(left / 1000)) : undefined }}
    />
  );
}

/** Reload the Portal's own frame (a press only). */
function reloadPortal(): void {
  try { window.location.reload(); } catch { /* the card's words still say what to do */ }
}

/**
 * A section whose code could not be fetched, with the lab on. Loading code asks nothing of the portal, so nothing in the
 * organisation changed. The first failures offer Try again; from the second in a row the one fix is to reload the Portal,
 * since the likeliest cause then is that Mini was updated while the Portal was open. Nothing happens without a press.
 */
export function PremendedSectionFailed({ fails, onRetry, onReload = reloadPortal }: { fails: number; onRetry: () => void; onReload?: () => void }) {
  const again = fails >= 2;
  return (
    <ErrorCard
      title="This section could not load"
      tone="error"
      level={3}
      happened="The Portal could not load the code for this section, so it can’t show it."
      safe="Nothing in your organisation was changed."
      todo={again ? "Mini may have been updated while the Portal was open. Reload the Portal to load its newest version." : "Try again."}
      action={again ? { label: "Reload the Portal", icon: "refresh", onClick: onReload } : { label: "Try again", icon: "refresh", onClick: onRetry }}
      attrs={{ "data-portal-failure": "section", "data-fails": String(fails) }}
    />
  );
}
