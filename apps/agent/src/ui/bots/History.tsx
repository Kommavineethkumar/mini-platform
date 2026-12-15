// A bot's version history on the Studio's Profile tab (flow AGT-43): the last saves of who it is and how it behaves,
// newest first, each with what changed in plain words and a way to put it back. Open shows one version on its own,
// read-only: what it removed and added against the one before it, and everything it holds. Restoring is itself a new
// version, so it can be undone: the restored row carries an Undo that puts back the version before it, again as a new
// version. A read that fails says so; it is never drawn as a bot with no history.
import { Button, Chip, EmptyPanel, useFieldId } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { type BotVersion, botVersionOf, numberedVersions, sameBotVersion, versionChanges, versionChangesLine, versionDiff, versionFacts } from "../../core/bot-history";
import type { Conversation } from "../../core/types";
import { stampText } from "../bot";
import type { Controller } from "../controller";
import { errText, saveErrorText } from "./actions";

/** What a version did, against the one before it in the list. */
function whatChanged(v: BotVersion, older: BotVersion | undefined): string {
  if (v.restoredFrom !== undefined) return `Restored the version from ${stampText(v.restoredFrom)}`;
  return older ? versionChangesLine(versionChanges(older, v)) : "The earliest version kept";
}

/** What one version removed and added against the one before it, as Removed and Added cards per changed part. */
function Changes({ v, older }: { v: BotVersion; older: BotVersion | undefined }) {
  if (!older) return <div class="muted bs-note">The earliest version kept, so there is nothing before it to compare with.</div>;
  const diff = versionDiff(older, v);
  if (!diff.length) return <div class="muted bs-note">Nothing changed against the version before it.</div>;
  return (
    <ul class="bs-version-diff" aria-label="What changed">
      {diff.map((d) => (
        <li key={d.label} class="bs-version-part">
          <div class="bs-version-label">The {d.label}</div>
          {!d.removed.length && !d.added.length ? <div class="muted bs-note">Same items, in another order.</div> : (
            <div class="bs-version-cards">
              {d.removed.length > 0 && (
                <div class="bs-version-card removed">
                  <b>Removed</b>
                  {d.removed.map((x) => <p key={x}>{x}</p>)}
                </div>
              )}
              {d.added.length > 0 && (
                <div class="bs-version-card added">
                  <b>Added</b>
                  {d.added.map((x) => <p key={x}>{x}</p>)}
                </div>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

/** One version on its own, read-only: what changed, then everything it holds. */
function OpenVersion({ v, older, label, actions }: { v: BotVersion; older: BotVersion | undefined; label: string; actions: ComponentChildren }) {
  return (
    <section class="bs-version-open" aria-label={label}>
      <div class="bs-version-label">What changed</div>
      <Changes v={v} older={older} />
      <div class="bs-version-label">What this version holds</div>
      <dl class="bs-version-facts">
        {versionFacts(v).map(([k, lines]) => (
          <div key={k}>
            <dt>{k[0]?.toUpperCase()}{k.slice(1)}</dt>
            {lines.map((x) => <dd key={x}>{x}</dd>)}
          </div>
        ))}
      </dl>
      <div class="bs-version-acts">{actions}</div>
    </section>
  );
}

export function BotHistory({ c, conv, versions, running }: { c: Controller; conv: Conversation; versions: readonly BotVersion[] | undefined; running: boolean }) {
  const id = useFieldId("bs-history");
  const [failed, setFailed] = useState("");
  const [checking, setChecking] = useState(false);
  const readFlight = useRef(false);
  const restoring = useRef(false);
  const [busy, setBusy] = useState<{ at: number; undo: boolean } | undefined>();
  const [error, setError] = useState("");
  const [done, setDone] = useState<"" | "restored" | "undone">("");
  const [open, paintOpen] = useState<{ at: number } | undefined>();
  const openNow = useRef<typeof open>();
  const setOpen = (next: typeof open) => { openNow.current = next; paintOpen(next); };
  // Only the newest read counts: a slow one that fails after a later one worked must not say the list is missing.
  const read = useRef(0);

  // The list lives in the view (the controller puts it there on every read and every save), so it follows a save made
  // on any tab. This reads it once for the bot being shown, and again when the person asks to try again.
  const load = useCallback(async (retry = false) => {
    if (readFlight.current) return;
    readFlight.current = true;
    setChecking(retry);
    const mine = ++read.current;
    try {
      await c.loadBotHistory(conv.id);
      if (mine === read.current) setFailed("");
    } catch (e) {
      if (mine === read.current) setFailed(errText(e));
    } finally {
      if (mine === read.current) {
        readFlight.current = false;
        setChecking(false);
      }
    }
  }, [c, conv.id]);

  useEffect(() => {
    void load();
    return () => { read.current++; readFlight.current = false; };
  }, [load]);

  /** Put `v` back as a new version. `undo` says it takes back the restore on top, which only changes the words. */
  const restore = async (v: BotVersion, undo = false) => {
    if (restoring.current || running) return;
    restoring.current = true;
    setBusy({ at: v.at, undo });
    setError("");
    setDone("");
    try {
      await c.restoreBotVersion(conv.id, v.at);
      // Leave alone anything opened after this restore started, even the same version reopened.
      if (openNow.current === open) setOpen(undefined);
      setDone(undo ? "undone" : "restored");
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
  // The restored row's Undo: the bot is on a restore, and the version just before it (the bot as it was) is still kept.
  const undoTo = current && top?.restoredFrom !== undefined ? list?.[1] : undefined;
  const locked = running || busy !== undefined;

  return (
    <section class="bs-card" aria-label="History">
      <div class="bs-card-title">History</div>
      <div class="hint">The last saves of who {conv.title} is and how it behaves. Its picture, schedules, triggers and handoffs are not kept here.</div>
      {failed ? <div class={checking ? "bs-note" : "bs-error"}>
          <div role={checking ? "status" : "alert"}>{checking ? "Checking saved history…" : `Could not load its history. ${failed}`}</div>
          <div class="bs-row"><Button size="sm" icon="refresh" busy={checking} onClick={() => void load(true)}>Retry</Button></div>
        </div>
        : !list ? <div class="muted bs-note">Loading…</div>
        : !list.length ? <EmptyPanel size="compact" icon={null} title="No earlier versions yet." body="Each save adds one, and you can go back to any of the last ten." />
        : (
          <ol class="bs-history">
            {list.map((v, i) => {
              const rowId = `${id}-${v.at}`;
              const isCurrent = current && i === 0;
              const isOpen = open?.at === v.at;
              const describedBy = running ? `${rowId} ${waitId}` : rowId;
              const returnToRow = (from: EventTarget | null) => {
                if (from instanceof HTMLButtonElement && from.ownerDocument.activeElement === from) {
                  from.closest(".bs-history-item")?.querySelector<HTMLButtonElement>('.bs-handoff-row > button[aria-expanded="true"]')?.focus({ preventScroll: true });
                }
              };
              const restoreButton = (words: string, fromPreview = false) => (
                <Button size="sm" disabled={locked} describedBy={describedBy} onClick={event => {
                  if (restoring.current || running) return;
                  if (fromPreview) {
                    if (!open || openNow.current !== open) return;
                    returnToRow(event.currentTarget);
                  }
                  void restore(v);
                }}>{busy?.at === v.at && !busy.undo ? "Restoring…" : words}</Button>
              );
              return (
                <li key={v.at} class="bs-history-item">
                  <div class="bs-handoff-row">
                    <div class="bd-text" id={rowId}>
                      <span class="bd-t">v{v.n} <time dateTime={new Date(v.at).toISOString()}>{stampText(v.at)}</time></span>
                      <span class="bd-s bs-history-what">{whatChanged(v, list[i + 1])}</span>
                    </div>
                    <Button size="sm" kind="ghost" expanded={isOpen} describedBy={rowId} onClick={() => setOpen(openNow.current?.at === v.at ? undefined : { at: v.at })}>{isOpen ? "Close" : "Open"}</Button>
                    {isCurrent && <Chip tone="ok">Current</Chip>}
                    {isCurrent && undoTo && (
                      <Button size="sm" disabled={locked} describedBy={describedBy} onClick={() => void restore(undoTo, true)}>{busy?.undo ? "Undoing…" : "Undo"}</Button>
                    )}
                    {!isCurrent && restoreButton("Restore")}
                  </div>
                  {isOpen && (
                    <div id={`${rowId}-open`}>
                      <OpenVersion v={v} older={list[i + 1]} label={`The version from ${stampText(v.at)}`}
                        actions={<>
                          {isCurrent ? <span class="muted bs-note">This is the bot as it is now.</span> : restoreButton("Restore this version", true)}
                          <Button size="sm" kind="ghost" onClick={(event) => {
                            if (openNow.current !== open) return;
                            returnToRow(event.currentTarget);
                            setOpen(undefined);
                          }}>Close</Button>
                        </>} />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      {running && !!list?.length && <div class="muted bs-note" id={waitId}>Wait for the current run to finish before restoring a version.</div>}
      {error && <div class="bs-error" role="alert">{error}</div>}
      {done === "restored" && !error && <div class="bs-ok" role="status">Restored as a new version, so it can be undone.</div>}
      {done === "undone" && !error && <div class="bs-ok" role="status">Undone: the bot is back as it was, as a new version.</div>}
    </section>
  );
}
