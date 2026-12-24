// Stain (labs, moonshots.html#stain): the washes and vouches the person pressed, kept on this device for a day so a reload
// does not lose them (ui/stainKept.ts). Shown in the memory sheet with the lab on, each one with when it ends and Take back,
// and Take back all. Taking one back only marks the value again; it never changes what Mini asks.
//
// Take back keeps the keyboard's place (as Forget does in the shell's What Stain kept): the next row's Take back takes the
// focus, or the one before it after the last row, or the sheet's Close once nothing is left; a take-back that fails keeps the
// row and puts the focus back on its button. A polite status line says what went and how many are left. A card or routing
// number is spoken by its kind, never by its bullets or digits, and shown by its kind and last digits (round two hundred and
// twelve: `keptShown`, however its digits are separated).
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { numberDigits, numberKind } from "../core/stain-number";
import { stainOn, type VouchSaid, type WashSource } from "../core/stain-wash";
import type { Controller } from "./controller";
import { endsIn, stainKeptIn, type StainKeptEntry } from "./stainKept";

const WASHED: Record<WashSource, string> = {
  yours: "your own address",
  contact: "in your contacts",
  member: "in your team workspace",
  sent: "you allowed a send to it before",
  typed: "in your own message",
};
const SAID: Record<VouchSaid, string> = { wrote: "you wrote it", checked: "you checked it" };

/** "Washed in its chat: in your own message. From example.com." or "Vouched for one send: you checked it. From example.com." */
export function keptLine(e: StainKeptEntry): string {
  const what = e.how === "wash" ? `Washed in its chat: ${WASHED[e.source ?? "typed"]}.` : `Vouched for one send: ${SAID[e.said ?? "checked"]}.`;
  return `${what} From ${e.origin}.`;
}

/**
 * A value that is a payment card or bank routing number, whole or masked as the host shows them (`•••• 4242`, `•••••• 021`,
 * `••-34-56`), by its kind; undefined for anything else. Round two hundred and twelve: a whole number is read by the one rule
 * in ../core/stain-number.ts (`numberKind`), so a card number written with dots, slashes, underscores, no separators or
 * mixed ones (`4242.4242.4242.4242`, `4242/4242/4242/4242`, `4242 4242-4242.4242`) is a card number here too.
 */
export function keptKind(value: string): "card" | "routing" | undefined {
  const v = value.trim();
  if (/^[•*]{2,}[ -]?\d{4}$/.test(v)) return "card";
  if (/^[•*]{2,}[ -]?\d{3}$/.test(v) || /^[•*]{2}-\d{2}-\d{2}$/.test(v)) return "routing";
  return numberKind(v);
}

/**
 * The value as a row shows it: a card or routing number by its kind and last digits ("Card number ending 4242"), anything
 * else as written. Round two hundred and twelve: the washes and vouches list shows it so too, as the memory sheet's own list does.
 */
export function keptShown(value: string): string {
  const kind = keptKind(value);
  const digits = numberDigits(value);
  if (kind === "card") return `Card number ending ${digits.slice(-4)}`;
  if (kind === "routing") return `Routing number ending ${digits.slice(-3)}`;
  return value;
}

/** The row as it is spoken (its Take back's name and the status line): the value with its site, a card or routing number by its kind. */
export function keptSpoken(e: Pick<StainKeptEntry, "value" | "origin">): string {
  const kind = keptKind(e.value);
  if (kind === "card") return `a card number from ${e.origin}`;
  if (kind === "routing") return `a routing number from ${e.origin}`;
  return `${e.value} from ${e.origin}`;
}

/** What the status line says after one row is taken back; `left` counts the presses still kept here, the rows not shown included. */
export function tookBackSaid(e: Pick<StainKeptEntry, "value" | "origin" | "how">, left: number): string {
  return `Took back your ${e.how} of ${keptSpoken(e)}. ${left > 0 ? `${left} still kept.` : "Nothing is kept now."}`;
}

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

export function StainKept({ c }: { c: Controller }) {
  const [said, setSaid] = useState("");
  // Where the keyboard goes after a take-back: the `at`-th row's Take back, or (below 0) the sheet's Close, else this list's heading.
  const box = useRef<HTMLElement>(null);
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("button.stain-take-back")[focusReq.at] : undefined;
    const close = el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");
    (row ?? close ?? el?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [focusReq.n]);

  if (!stainOn(c.mini?.settings) || typeof c.stainKeptList !== "function") return null;
  const now = Date.now();
  const ws = c.mini.context?.workspace;
  const list = stainKeptIn(c.stainKeptList(), ws, now);
  // Once the last row went, the heading and the status line stay, so the keyboard and the words have somewhere to be.
  if (!list.length && !said) return null;
  const shown = list.slice(0, SHOWN);
  const more = list.length - SHOWN;
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));

  const takeBack = (e: StainKeptEntry, at: number) => {
    let ok = false;
    try {
      ok = c.takeBackStain(e.runId, e.key, e.how, e.stepId);
    } catch {
      ok = false;
    }
    if (!ok) {
      setSaid(`Did not take back ${keptSpoken(e)}. It is still kept.`);
      askFocus(at);
      return;
    }
    const left = stainKeptIn(c.stainKeptList(), ws, Date.now());
    setSaid(tookBackSaid(e, left.length));
    // The next row's Take back takes this one's place; after the last, the one before; with none left, Close.
    const rows = Math.min(left.length, SHOWN);
    askFocus(rows === 0 ? -1 : Math.min(at, rows - 1));
  };

  return (
    <section ref={box} aria-label="Washes and vouches you pressed">
      <div class="menu-head" tabIndex={-1} style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Washes and vouches you pressed</div>
      <div class="mem-sub">Kept on this device for “Warn before web text is sent” (Labs), each for a day. They change what the Agent's card says about a value, never what Mini asks.</div>
      {shown.length > 0 && (
        <ul class="mem-list">
          {shown.map((e, i) => (
            <li key={`${e.runId}\n${e.key}\n${e.how}\n${e.stepId ?? ""}`}>
              <div class="mem-text">
                <code class="stain-val" title={keptShown(e.value)}>{keptShown(e.value)}</code>
                <div class="mem-sub">{keptLine(e)} {endsIn(e.until, now)}.</div>
              </div>
              <Button size="sm" kind="ghost" class="stain-take-back" label={`Take back: mark ${keptSpoken(e)} again`} onClick={() => takeBack(e, i)}>Take back</Button>
            </li>
          ))}
        </ul>
      )}
      {shown.length > 0 && (
        <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
          <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? `And ${more} more.` : ""}</span>
          <Button size="sm" kind="ghost" onClick={() => { setSaid(""); c.takeBackAllStain(); }}>Take back all</Button>
        </div>
      )}
      <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }} data-stain-kept-said>{said}</div>
    </section>
  );
}
