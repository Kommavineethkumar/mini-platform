// "Watch this page…" (everyday basics, round two): one small question before anything starts, because it starts something that
// keeps running. It says what Mini will do, that it only runs while Mini is open, and where to stop it; Start watching then asks
// Recipes to run its own "Watch a web page" recipe every day (watchPage.ts). Nothing is read from the page here.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote } from "@mini/kit";
import { WATCH_ALREADY, WATCH_STARTED, WATCH_WHAT, WATCH_WHEN, WATCH_WHERE, watchNotes, watchUrl } from "../core/watchPage";
import { displayUrl } from "../core/url";
import type { Tab } from "../core/types";
import { quietToast } from "../live";
import { useOcclusion } from "../tabActions";
import { startWatch, type WatchOutcome } from "../watchPage";

export function WatchPageDialog({ tab, onClose, start = startWatch }: {
  /** The tab as it was when the person asked: its page is the one watched, even if the tab moves on behind the dialog. */
  tab: Pick<Tab, "url" | "private" | "agent">;
  onClose(): void;
  start?: (tab: Pick<Tab, "url" | "private" | "agent">) => Promise<WatchOutcome>;
}) {
  useOcclusion(true, "watch-page");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [already, setAlready] = useState(false);
  const gone = useRef(false);
  useLayoutEffect(() => () => { gone.current = true; }, []);
  const go = async () => {
    if (busy) return;
    setBusy(true); setError("");
    const out = await start(tab).catch((e): WatchOutcome => ({ kind: "refused", text: (e as Error)?.message || "The watch couldn't be started." }));
    if (gone.current) return;
    setBusy(false);
    if (out.kind === "started") { quietToast(WATCH_STARTED); onClose(); }
    else if (out.kind === "already") setAlready(true);
    else setError(out.text);
  };
  return (
    <Dialog title="Watch this page" sub={displayUrl(watchUrl(tab.url))} width={440} onClose={() => { if (!busy) onClose(); }}
      footer={already
        ? <Button kind="primary" onClick={onClose}>Done</Button>
        : <>
            <Button kind="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button kind="primary" onClick={() => void go()} disabled={busy}>{busy ? "Starting…" : "Start watching"}</Button>
          </>}>
      {already
        ? <p class="watch-p" role="status">{WATCH_ALREADY}</p>
        : <>
            <p class="watch-p">{WATCH_WHAT}</p>
            <p class="watch-p" data-testid="watch-when">{WATCH_WHEN}</p>
            <p class="watch-p muted">{WATCH_WHERE}</p>
            {watchNotes(tab.url).map((note) => <p key={note} class="watch-p" role="note" data-testid="watch-note">{note}</p>)}
          </>}
      <ErrorNote error={error} />
    </Dialog>
  );
}
