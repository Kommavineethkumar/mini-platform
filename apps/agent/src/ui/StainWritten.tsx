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
import { Button, IconButton, ago } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { WrittenRow } from "../core/stain-notes";
import { CLIPBOARD_VIA, MEMORY_VIA } from "../core/stain-carry";
import { stainOn } from "../core/stain-wash";
import type { Controller } from "./controller";
import { keptKind, keptSpoken } from "./StainKeptList";
import { spotButton, spotFailedSaid, spotLabel, spotOpenedSaid } from "./stainSpot";

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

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

/** What the status line says after Forget: one row (`row`, with `left` still kept), or every row (no `row`). */
export function writtenForgotSaid(row: Pick<WrittenRow, "value" | "origin"> | undefined, left: number): string {
  if (!row) return "Forgot every value here. None is kept now.";
  const rest = left === 0 ? "None is kept now." : left === 1 ? "1 is still kept." : `${left} are still kept.`;
  return `Forgot ${keptSpoken(row)}. It is no longer marked when read back. ${rest}`;
}

/** What the status line says when storage would not forget. */
export const WRITTEN_FAILED = "It was not forgotten. Storage is busy.";

export function StainWritten({ c }: { c: Controller }) {
  const on = stainOn(c.mini?.settings) && typeof c.stainWrittenList === "function";
  const ws = c.mini?.context?.workspace ?? "";
  const [rows, setRows] = useState<WrittenRow[]>([]);
  const [said, setSaid] = useState("");
  const [confirming, setConfirming] = useState(false);
  const busy = useRef(false);
  const box = useRef<HTMLElement>(null);
  // Where the keyboard goes next: the `at`-th row's Forget; -1 the sheet's Close (else this list's heading); -2 Forget all;
  // -3 the confirm's Cancel.
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));

  useEffect(() => {
    if (!on) {
      setRows([]);
      return;
    }
    let live = true;
    c.stainWrittenList().then(
      (list) => { if (live) setRows(list); },
      () => { if (live) setRows([]); },
    );
    return () => { live = false; };
  }, [on, ws]);

  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const named = (label: string) => [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === label);
    // Each row's own Forget, never one of its Open buttons (round one hundred and four).
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("ul.mem-list > li > button")[focusReq.at] : undefined;
    const target = focusReq.at === -2 ? named("Forget all") : focusReq.at === -3 ? named("Cancel") : row;
    const close = el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");
    (target ?? close ?? el?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [focusReq.n]);

  if (!on) return null;
  // Once the last row went, the heading and the status line stay, so the keyboard and the words have somewhere to be.
  if (!rows.length && !said) return null;
  const more = rows.length - SHOWN;

  const forget = async (row: WrittenRow | undefined, at: number) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await c.forgetStainWritten(row ? { value: row.value, origin: row.origin } : undefined);
    } catch {
      busy.current = false;
      setConfirming(false);
      setSaid(WRITTEN_FAILED);
      askFocus(row ? at : -2);
      return;
    }
    const left = await c.stainWrittenList().catch(() => [] as WrittenRow[]);
    busy.current = false;
    setConfirming(false);
    setRows(left);
    setSaid(writtenForgotSaid(row, left.length));
    // The next row's Forget takes this one's place; after the last, the one before; with none left, Close.
    const shown = Math.min(left.length, SHOWN);
    askFocus(!row || shown === 0 ? -1 : Math.min(at, shown - 1));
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
                          label={spotLabel(spot)}
                          title={spot.app === "notes" ? undefined : spot.path}
                          onClick={() => setSaid(c.openStainSpot(spot) ? spotOpenedSaid(spot) : spotFailedSaid(spot))}
                        >
                          {spotButton(spot)}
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
      <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }} data-stain-written-said>
        {said}
      </div>
    </section>
  );
}
