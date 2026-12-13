// Stain (labs, round ninety-eight; round seventy-seven's "a sheet to see or forget kept values"): the values from web pages
// the agent put into Mini in this workspace, as the Agent keeps them on this device for 7 days (core/stain-carry.ts): a
// note or a file it wrote, its memory, or a paste that carried the private clipboard flavour. A later chat that reads one
// back marks it again with its site, but until now the person could not see that list (a value kept through memory or a
// paste shows no mark anywhere) or forget one value short of the shell's Forget all. Shown in the memory sheet with the lab
// on: one row per value and site, with where it went and when, each with Forget, and Forget all behind a confirm. Forget
// asks the same forget the shell's sheet asks of the worker (core/stain-notes.ts), here as the person's own press in the
// Agent's own view: it only removes, in this workspace only, and nothing leaves Mini. A card or routing number is shown and
// spoken by its kind with its last digits, never in full. After a Forget the keyboard goes to the next row's Forget, or the
// one before it after the last row, or the sheet's Close once nothing is left; a polite status line says what went.
// Round one hundred and one: a Forget that took something also tells Mini's window (the controller's `forgetStainWritten`,
// ui/stainForgotTell.ts), so the value's marks leave the notes and files open in this window at once.
// Round one hundred and four: a row whose value the Agent wrote into a note or a file it knows (core/stain-carry.ts `spots`)
// gets one quiet Open for each, at most three, newest first ("Open note “Ferry refund”", "Open refund.md"): a press opens
// that note in Notes, or that file in the app that wrote it, beside the chat (ui/stainSpot.ts), and the status line says so.
// It only opens: nothing is written, sent or asked, and the keyboard stays on the button.
// Round one hundred and thirteen: a file the person renamed in Files since is shown and opened at its new path (Mini's window
// tells the Agent, and the controller's `noteStainMoved` follows it in storage; the list reads again), and a press on a note's
// Open first asks Notes whether it is in Trash (the controller's `stainNoteInTrash`): one that is reads "Note “Ferry refund” is
// in Trash", is not opened, and the status line says how to open it; the keyboard stays on the button.
// Round one hundred and thirty-four: the list says so before a press too. When it is shown with notes in it, the view asks
// Notes' Trash once for the notes listed (the controller's `stainNotesInTrash`, one call for the showing, not one per row), and
// a note there reads "Note “Ferry refund” is in Trash" at once, as on Mini's own card and What Stain kept. Its Open still asks
// again on a press, so a note restored since opens. When Notes cannot be asked, the rows show as before.
// Round one hundred and thirty-seven: a note can go to Trash or come back while the sheet stays open. When the view comes back
// (the document visible again after hidden, or the window focused again), the list asks Notes' Trash again, the same one call
// for the notes listed, at most once every 5 seconds, and the marks follow its answer; the keyboard stays where it is. With
// the lab off, or when Notes cannot be asked, the rows stay as they are.
import { Button, IconButton, ago } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { WrittenRow } from "../core/stain-notes";
import { CLIPBOARD_VIA, MEMORY_VIA } from "../core/stain-carry";
import { stainOn } from "../core/stain-wash";
import type { Controller } from "./controller";
import { keptKind, keptSpoken } from "./StainKeptList";
import type { CarriedSpot } from "../core/stain-carry";
import { spotButton, spotFailedSaid, spotLabel, spotOpenedSaid, spotTrashSaid } from "./stainSpot";

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

/** Round one hundred and thirty-seven: the least time between two asks of Notes' Trash while the sheet stays open. */
export const TRASH_AGAIN_MS = 5_000;

/** The value as the row shows it: a card or routing number by its kind and last digits, anything else as written. */
export function writtenShown(value: string): string {
  const kind = keptKind(value);
  const digits = value.replace(/\D/g, "");
  if (kind === "card") return `Card number ending ${digits.slice(-4)}`;
  if (kind === "routing") return `Routing number ending ${digits.slice(-3)}`;
  return value;
}

/** An app the value went into, in words: memory and a paste are not apps. */
const placeWord = (p: string): string => (p === MEMORY_VIA ? "memory" : p === CLIPBOARD_VIA ? "a pasted message" : p);

/** "Notes", "Notes and Editor", "Notes, Editor and memory". */
function joined(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "2 days ago" style, in the middle of a sentence: "just now", "5 min ago", "yesterday", "on Dec 3". */
function whenSaid(at: number, now: number): string {
  const w = ago(at, now);
  return /\d$/.test(w) && !/ago$/.test(w) ? `on ${w}` : `${w.charAt(0).toLowerCase()}${w.slice(1)}`;
}

/** The row's second line: "From harbourferries.example. In Notes and Editor, 2 h ago." */
export function writtenLine(row: Pick<WrittenRow, "origin" | "places" | "at">, now = Date.now()): string {
  return `From ${row.origin}. In ${joined(row.places.map(placeWord))}, ${whenSaid(row.at, now)}.`;
}

const keptSaid = (left: number) => left === 0 ? "None is kept now." : left === 1 ? "1 is still kept." : `${left} are still kept.`;

/** What the status line says after Forget: one row (`row`, with `left` still kept), or every row (no `row`). */
export function writtenForgotSaid(row: Pick<WrittenRow, "value" | "origin"> | undefined, left: number): string {
  const rest = keptSaid(left);
  if (!row) return left ? `The Forget all request finished. ${rest}` : `Forgot every value here. ${rest}`;
  return `Forgot ${keptSpoken(row)}. It is no longer marked when read back. ${rest}`;
}

/** What the status line says when storage would not forget. */
export const WRITTEN_FAILED = "It was not forgotten. Storage is busy.";

const writtenScope = (c: Controller) => JSON.stringify([c.mini?.context?.account, c.mini?.context?.workspace]);

export function StainWritten({ c }: { c: Controller }) {
  if (!stainOn(c.mini?.settings) || typeof c.stainWrittenList !== "function") return null;
  const scope = writtenScope(c);
  return <StainWrittenWorkspace key={scope} c={c} scope={scope} />;
}

function StainWrittenWorkspace({ c, scope }: { c: Controller; scope: string }) {
  const [rows, setRows] = useState<WrittenRow[]>([]);
  const [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryable = useRef(false);
  const owner = useRef<Controller>();
  const current = () => owner.current === c && stainOn(c.mini?.settings) && writtenScope(c) === scope;
  const [said, setSaid] = useState("");
  // The notes Notes listed in its Trash on a press here (round one hundred and thirteen), by id; asked again on each press.
  const [trashed, setTrashed] = useState<ReadonlySet<string>>(() => new Set());
  // Round one hundred and thirty-four: whether this showing already asked Notes' Trash for its listed notes, and the notes a
  // press answered since (fresher than that ask, so its late answer leaves them as the press said).
  const trashAsked = useRef(false);
  const pressedTrash = useRef(new Set<string>());
  // Round one hundred and thirty-seven: the rows on screen, when Notes' Trash was last asked, and which ask is the latest (an
  // older answer arriving after a newer ask is dropped).
  const shownRows = useRef<readonly WrittenRow[]>([]);
  const trashAskedAt = useRef(0);
  const trashAsk = useRef(0);
  const [confirming, setConfirming] = useState(false);
  const busy = useRef(false);
  const box = useRef<HTMLElement>(null);
  // Where the keyboard goes next: the `at`-th row's Forget; -1 the sheet's Close (else this list's heading); -2 Forget all;
  // -3 the confirm's Cancel; -4 the read-only Retry.
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));

  const read = async (at?: number) => {
    if (!current()) return;
    retryable.current = false;
    try {
      const left = await c.stainWrittenList();
      if (!current()) return;
      setRows(left);
      shownRows.current = left;
      setFailed(false);
      void markTrash(left);
      if (at !== undefined) askFocus(left.length ? Math.min(at, Math.min(left.length, SHOWN) - 1) : -1);
      return left;
    } catch {
      if (!current()) return;
      setRows([]);
      shownRows.current = [];
      retryable.current = true;
      setFailed(true);
      if (at !== undefined) askFocus(-4);
    }
  };

  /** Ask Notes' Trash once for this showing, for the notes the list shows (round one hundred and thirty-four). */
  const markTrash = async (left: readonly WrittenRow[]) => {
    if (trashAsked.current) return;
    await askTrash(left);
  };

  /**
   * Ask Notes' Trash, one call for the notes the list shows, and mark them as it answers (rounds one hundred and thirty-four
   * and thirty-seven). A press answered since the ask began is fresher, so it stays as the press said.
   */
  const askTrash = async (left: readonly WrittenRow[]) => {
    if (typeof c.stainNotesInTrash !== "function") return;
    const notes = left.slice(0, SHOWN).flatMap((r) => r.spots.flatMap((s) => (s.app === "notes" ? [s.note] : [])));
    if (!notes.length) return;
    trashAsked.current = true;
    trashAskedAt.current = Date.now();
    const ask = ++trashAsk.current;
    pressedTrash.current = new Set();
    const listed = await c.stainNotesInTrash(notes);
    if (!listed || !current() || ask !== trashAsk.current) return;
    setTrashed((had) => {
      const next = new Set(had);
      for (const n of notes) if (!pressedTrash.current.has(n)) { if (listed.has(n)) next.add(n); else next.delete(n); }
      return next.size === had.size && [...next].every((n) => had.has(n)) ? had : next;
    });
  };

  useLayoutEffect(() => {
    owner.current = c;
    trashAsked.current = false;
    trashAskedAt.current = 0;
    pressedTrash.current = new Set();
    shownRows.current = [];
    void read();
    return () => { owner.current = undefined; };
  }, [c, scope]);

  // Round one hundred and thirteen: kept files followed a rename the person made in Files: read again, so the Opens name the
  // new path. Only the rows change; the keyboard stays where it is.
  useEffect(() => (typeof c.onStainMoved === "function" ? c.onStainMoved(() => { void read(); }) : undefined), [c, scope]);

  // Round one hundred and thirty-seven: the view came back (shown again, or the window focused again) while the sheet stayed
  // open: ask Notes' Trash again for the notes listed, at most once every 5 seconds. Only the marks change; the keyboard stays.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === "hidden" || !current()) return;
      if (Date.now() - trashAskedAt.current < TRASH_AGAIN_MS) return;
      void askTrash(shownRows.current);
    };
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      window.removeEventListener("focus", again);
    };
  }, [c, scope]);

  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const named = (label: string) => [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === label);
    // Each row's own Forget, never one of its Open buttons (round one hundred and four).
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[focusReq.at] : undefined;
    const target = focusReq.at === -2 ? named("Forget all") : focusReq.at === -3 ? named("Cancel") : focusReq.at === -4 ? named("Retry saved values") : row;
    const close = el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");
    (target ?? close ?? el?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [focusReq.n]);

  // Once the last row went, the heading and the status line stay, so the keyboard and the words have somewhere to be.
  if (!rows.length && !said && !failed) return null;
  const more = rows.length - SHOWN;

  const retry = async () => {
    if (!current() || !retryable.current || busy.current) return;
    busy.current = true;
    setRetrying(true);
    const left = await read(0);
    busy.current = false;
    if (current()) {
      setRetrying(false);
      if (left) setSaid(keptSaid(left.length));
    }
  };

  /** A press on an Open: a note Notes lists in its Trash is not opened (round one hundred and thirteen); anything else opens. */
  const open = async (spot: CarriedSpot) => {
    if (spot.app === "notes" && typeof c.stainNoteInTrash === "function") {
      const inTrash = await c.stainNoteInTrash(spot.note);
      if (!current()) return;
      if (inTrash !== undefined) pressedTrash.current.add(spot.note);
      if (inTrash !== undefined) setTrashed((had) => {
        if (had.has(spot.note) === inTrash) return had;
        const next = new Set(had);
        if (inTrash) next.add(spot.note); else next.delete(spot.note);
        return next;
      });
      if (inTrash) { setSaid(spotTrashSaid(spot)); return; }
    }
    setSaid(c.openStainSpot(spot) ? spotOpenedSaid(spot) : spotFailedSaid(spot));
  };

  const forget = async (row: WrittenRow | undefined, at: number) => {
    if (!current() || retryable.current || busy.current) return;
    busy.current = true;
    try {
      await c.forgetStainWritten(row ? { value: row.value, origin: row.origin } : undefined);
      if (!current()) return;
      setConfirming(false);
      const left = await read(row ? at : -1);
      if (current()) setSaid(left ? writtenForgotSaid(row, left.length) : "The Forget request finished.");
    } catch {
      if (current()) {
        setConfirming(false);
        setSaid(WRITTEN_FAILED);
        askFocus(row ? at : -2);
      }
    } finally { busy.current = false; }
  };

  return (
    <section ref={box} aria-label="Values from web pages the agent put into Mini">
      <div class="menu-head" tabIndex={-1} style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Values from web pages the agent put into Mini</div>
      {rows.length > 0 && (
        <>
          <div class="mem-sub">
            Kept on this device for 7 days for Stain (Labs). When a later chat reads one back from a note, a file, memory or a paste, it is marked
            again with its site. Forget one and it is read back unmarked, and its marks leave the notes and files open in this window.
          </div>
          <ul class="mem-list">
            {rows.slice(0, SHOWN).map((r, i) => (
              <li key={`${r.value}\n${r.origin}`}>
                <div class="mem-text">
                  {writtenShown(r.value)}
                  <div class="mem-sub">{writtenLine(r)}</div>
                  {r.spots.length > 0 && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)", marginTop: "var(--sp-05)" }} data-stain-written-spots>
                      {r.spots.map((spot) => (
                        <Button
                          key={spot.app === "notes" ? spot.note : spot.path}
                          size="sm"
                          kind="ghost"
                          label={spotLabel(spot, spot.app === "notes" && trashed.has(spot.note))}
                          title={spot.app === "notes" ? undefined : spot.path}
                          onClick={() => void open(spot)}
                        >
                          {spotButton(spot, spot.app === "notes" && trashed.has(spot.note))}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <IconButton icon="trash" size={13} label={`Forget ${keptSpoken(r)}`} onClick={() => void forget(r, i)} />
              </li>
            ))}
          </ul>
          {confirming ? (
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }} data-stain-written-confirm>
              <span style={{ fontSize: "var(--fs-sm)", flex: 1 }}>
                Forget all {rows.length === 1 ? "1 value" : `${rows.length} values`}? A later chat that reads them back won't mark them.
              </span>
              <Button size="sm" kind="danger" onClick={() => void forget(undefined, -1)}>
                Forget all
              </Button>
              <Button size="sm" kind="ghost" onClick={() => { setConfirming(false); askFocus(-2); }}>
                Cancel
              </Button>
            </div>
          ) : (
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
              <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? `And ${more} more.` : ""}</span>
              <Button size="sm" kind="ghost" label="Forget all values the agent put into Mini" onClick={() => { setConfirming(true); askFocus(-3); }}>
                Forget all
              </Button>
            </div>
          )}
        </>
      )}
      {failed && <>
        <p role="alert">Mini could not read which values are still kept.</p>
        <Button size="sm" disabled={retrying} onClick={() => void retry()}>Retry saved values</Button>
      </>}
      <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }} data-stain-written-said>
        {said}
      </div>
    </section>
  );
}
