// Stain (labs, moonshots.html#stain): the addresses the person allowed a clean send to, kept on this device so the wash
// still knows them after a reload (ui/stainKnown.ts). Shown in the memory sheet with the lab on, each one with Forget, and
// Forget all. Keeping an address only lets a value at it be washed with the person's press; it never skips a question Mini
// would ask (a washed send still goes to the host, which still asks). Forgetting one marks a value at that address again and
// takes back the washes pressed because of it (controller `forgetStainSent`). After a Forget the keyboard goes to the next
// row's Forget, or the one before it after the last row, or the sheet's Close once nothing is left; a polite status line says
// what went.
import { Button, IconButton, ago } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { stainOn } from "../core/stain-wash";
import type { Controller } from "./controller";
import { stainSentIn } from "./stainKnown";

/** "Allowed 5 min ago", "Allowed yesterday", "Allowed on Dec 3". */
function allowedWhen(at: number): string {
  const w = ago(at);
  return /\d$/.test(w) && !/ago$/.test(w) ? `Allowed on ${w}` : `Allowed ${w.charAt(0).toLowerCase()}${w.slice(1)}`;
}

/** The most rows listed; the rest are counted. */
const SHOWN = 8;

/** What the status line says after Forget; `left` counts the addresses still kept here, the rows not shown included. */
export function forgotSaid(address: string | undefined, left: number): string {
  if (address === undefined) return "Forgot every address here. Any wash you pressed because of them is taken back too.";
  const rest = left === 0 ? "None is kept now." : left === 1 ? "1 is still kept." : `${left} are still kept.`;
  return `Forgot ${address}. Any wash you pressed because of it is taken back too. ${rest}`;
}

export function StainSent({ c }: { c: Controller }) {
  const [said, setSaid] = useState("");
  // Where the keyboard goes after a Forget: the `at`-th row's Forget, or (below 0) the sheet's Close, else this list's heading.
  const box = useRef<HTMLElement>(null);
  const [focusReq, setFocusReq] = useState<{ n: number; at: number }>({ n: 0, at: -1 });
  useEffect(() => {
    if (!focusReq.n) return;
    const el = box.current;
    const row = focusReq.at >= 0 ? el?.querySelectorAll<HTMLButtonElement>("ul.mem-list > li button")[focusReq.at] : undefined;
    const close = el?.closest(".mini-sheet")?.querySelector<HTMLButtonElement>(".dh button[aria-label='Close']");
    (row ?? close ?? el?.querySelector<HTMLElement>(".menu-head"))?.focus();
  }, [focusReq.n]);

  if (!stainOn(c.mini?.settings) || typeof c.stainSentList !== "function") return null;
  const ws = c.mini.context?.workspace;
  const list = stainSentIn(c.stainSentList(), ws);
  // Once the last row went, the heading and the status line stay, so the keyboard and the words have somewhere to be.
  if (!list.length && !said) return null;
  const more = list.length - SHOWN;
  const askFocus = (at: number) => setFocusReq((x) => ({ n: x.n + 1, at }));

  const forget = (address: string | undefined, at: number) => {
    c.forgetStainSent(address);
    const left = stainSentIn(c.stainSentList(), ws).length;
    setSaid(forgotSaid(address, left));
    // The next row's Forget takes this one's place; after the last, the one before; with none left, Close.
    const rows = Math.min(left, SHOWN);
    askFocus(address === undefined || rows === 0 ? -1 : Math.min(at, rows - 1));
  };

  return (
    <section ref={box} aria-label="Addresses you allowed a send to">
      <div class="menu-head" tabIndex={-1} style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>Addresses you allowed a send to</div>
      {list.length > 0 && (
        <>
          <div class="mem-sub">
            Kept on this device for “Warn before web text is sent” (Labs). A value at one of these addresses can be washed with your press. Keeping an address here never skips a
            question Mini would ask. Forget one and the washes you pressed because of it are taken back too.
          </div>
          <ul class="mem-list">
            {list.slice(0, SHOWN).map((e, i) => (
              <li key={e.address}>
                <div class="mem-text">
                  {e.address}
                  <div class="mem-sub">{allowedWhen(e.at)}</div>
                </div>
                <IconButton icon="trash" size={14} label={`Forget ${e.address}, and take back its washes`} onClick={() => forget(e.address, i)} />
              </li>
            ))}
          </ul>
          <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
            <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1 }}>{more > 0 ? `And ${more} more.` : ""}</span>
            <Button size="sm" kind="ghost" label="Forget all, and take back their washes" onClick={() => forget(undefined, -1)}>
              Forget all
            </Button>
          </div>
        </>
      )}
      <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }} data-stain-sent-said>
        {said}
      </div>
    </section>
  );
}
