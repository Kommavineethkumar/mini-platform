// A bot's version history on the Studio's Profile tab: the last saves of who it is and how it behaves, newest first,
// each with what changed in plain words and a way to put it back. Restoring is itself a new version, so it can be
// undone from the same list. A read that fails says so; it is never drawn as a bot with no history.
import { Button, Chip, EmptyPanel, useFieldId } from "@mini/kit";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { type BotVersion, botVersionOf, numberedVersions, sameBotVersion, versionChanges, versionChangesLine } from "../../core/bot-history";
import type { Conversation } from "../../core/types";
import { stampText } from "../bot";
import type { Controller } from "../controller";
import { LoadFailed } from "./LoadFailed";
import { errText, saveErrorText } from "./actions";

/** What a version did, against the one before it in the list. */
function whatChanged(v: BotVersion, older: BotVersion | undefined): string {
  if (v.restoredFrom !== undefined) return `Restored the version from ${stampText(v.restoredFrom)}`;
  return older ? versionChangesLine(versionChanges(older, v)) : "The earliest version kept";
}

export function BotHistory({ c, conv, versions, running }: { c: Controller; conv: Conversation; versions: readonly BotVersion[] | undefined; running: boolean }) {
  const id = useFieldId("bs-history");
  const [failed, setFailed] = useState("");
  const restoring = useRef(false);
  const [busy, setBusy] = useState<number | undefined>();
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);
  // Only the newest read counts: a slow one that fails after a later one worked must not say the list is missing.
  const read = useRef(0);

  // The list lives in the view (the controller puts it there on every read and every save), so it follows a save made
  // on any tab. This reads it once for the bot being shown, and again when the person asks to try again.
  const load = useCallback(async () => {
    const mine = ++read.current;
    try {
      await c.loadBotHistory(conv.id);
      if (mine === read.current) setFailed("");
    } catch (e) {
      if (mine === read.current) setFailed(errText(e));
    }
  }, [c, conv.id]);

  useEffect(() => {
    void load();
    return () => { read.current++; };
  }, [load]);

  const restore = async (v: BotVersion) => {
    if (restoring.current || running) return;
    restoring.current = true;
    setBusy(v.at);
    setError("");
    setRestored(false);
    try {
      await c.restoreBotVersion(conv.id, v.at);
      setRestored(true);
    } catch (e) {
      setError(saveErrorText(e, conv.title));
    } finally {
      restoring.current = false;
      setBusy(undefined);
    }
  };

  // The newest kept version is the bot as it is unless something else changed the bot since (a pack import, a run).
  const list = versions && numberedVersions(versions);
  const top = list?.[0];
  const current = !!top && sameBotVersion(top, botVersionOf(conv, top.at));
  const waitId = `${id}-wait`;

  return (
    <section class="bs-card" aria-label="History">
      <div class="bs-card-title">History</div>
      <div class="hint">The last saves of who {conv.title} is and how it behaves. Its picture, schedules, triggers and handoffs are not kept here.</div>
      {failed ? <LoadFailed what="its history" reason={failed} onRetry={() => void load()} />
        : !list ? <div class="muted bs-note">Loading…</div>
        : !list.length ? <EmptyPanel size="compact" icon={null} title="No earlier versions yet." body="Each save adds one, and you can go back to any of the last ten." />
        : (
          <ol class="bs-history">
            {list.map((v, i) => {
              const rowId = `${id}-${v.at}`;
              const isCurrent = current && i === 0;
              return (
                <li key={v.at} class="bs-handoff-row">
                  <div class="bd-text" id={rowId}>
                    <span class="bd-t">v{v.n} <time dateTime={new Date(v.at).toISOString()}>{stampText(v.at)}</time></span>
                    <span class="bd-s bs-history-what">{whatChanged(v, list[i + 1])}</span>
                  </div>
                  {isCurrent
                    ? <Chip tone="ok">Current</Chip>
                    : <Button size="sm" disabled={running || busy !== undefined} describedBy={running ? `${rowId} ${waitId}` : rowId} onClick={() => void restore(v)}>{busy === v.at ? "Restoring…" : "Restore"}</Button>}
                </li>
              );
            })}
          </ol>
        )}
      {running && !!list?.length && <div class="muted bs-note" id={waitId}>Wait for the current run to finish before restoring a version.</div>}
      {error && <div class="bs-error" role="alert">{error}</div>}
      {restored && !error && <div class="bs-ok" role="status">Restored.</div>}
    </section>
  );
}
