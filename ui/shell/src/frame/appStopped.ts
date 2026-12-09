// Pre-mended, STA-11 after start ("This app stopped"; design hub settings.html#premended, FLOWS.md STA-11 and STA-03).
// An app whose page threw after it loaded sends `app.error` (the SDK runtime). The words here turn that into the three-part
// card (what happened, what is safe, the one thing to do) for a page the error left blank, and into one plain line for the
// quiet notice over a page that still shows something. Only with the lab on; AppFrame keeps its old words otherwise.
//
// What the words may claim, and why each is true: the other apps are separate documents, so they keep running; an app keeps
// what it saved in Mini's host (its frame has no storage of its own), so a crash in the page loses none of it; a reload starts
// the page again, so what it held only in memory may be lost, and the card says so before the person presses Reload.
// The one fix is Reload, and it does only that, on a press. The app's own message is the app's text, not Mini's: it goes
// behind Details, never in the headline.
//
// Pure: no preact, no store.

/** A stop counts as "again" when the same frame stopped before, was reloaded since, and the earlier stop is this recent. */
export const AGAIN_WITHIN_MS = 10 * 60_000;
/** The most of the app's own message kept for Details. */
const DETAILS_MAX = 400;

/** The last time this frame's page was left blank by an error, and which load of the frame it was. */
export interface LastStop { at: number; attempt: number }

/** Whether a blank stop on load `attempt` at `now` repeats `last`: an earlier load stopped, recently, and was reloaded. */
export function stoppedAgain(last: LastStop | undefined, attempt: number, now: number): boolean {
  return !!last && last.attempt < attempt && now - last.at >= 0 && now - last.at <= AGAIN_WITHIN_MS;
}

export interface StoppedWords {
  title: string;
  happened: string;
  safe: string;
  todo: string;
  /** The app's own message and its version, for Details. Undefined when there is nothing to show. */
  details?: string;
}

/** The card for a page an error left blank. `again`: it stopped before and was reloaded since (see `stoppedAgain`). */
export function stoppedCard(name: string, o: { again?: boolean; message?: string; version?: string } = {}): StoppedWords {
  const msg = (o.message ?? "").replace(/\s+/g, " ").trim();
  const said = msg.length > DETAILS_MAX ? `${msg.slice(0, DETAILS_MAX - 1)}…` : msg;
  const ver = o.version ? `${name} ${o.version}` : "";
  const details = [ver, said ? `${ver ? "It said: " : ""}${said}` : ""].filter(Boolean).join(". ") || undefined;
  return {
    title: o.again ? `${name} stopped again` : `${name} stopped`,
    happened: o.again
      ? `${name} ran into a problem again after it was reloaded, and has nothing left to show.`
      : `${name} ran into a problem and has nothing left to show.`,
    safe: `Your other apps keep running, and what ${name} already saved is kept.`,
    todo: o.again
      ? `Reload ${name} once more. If it keeps stopping, it may need an update, which its Library page shows. Anything it had not saved yet may be lost.`
      : `Reload ${name}. Anything it had not saved yet may be lost.`,
    details,
  };
}

/** The quiet notice over a page that still shows something: the head and the line under it. */
export function faultNote(name: string): { head: string; line: string } {
  return { head: `${name} ran into a problem`, line: `It is still open, and what it already saved is kept. Reload it if something looks wrong.` };
}
