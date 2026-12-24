// What the two lists at the very top of the Dashboard share (Notices.tsx, Questions.tsx): when a new one waits instead of pushing
// the page down, the button it waits behind, and where the keyboard goes when a row leaves its list.
import { useEffect, useState } from "preact/hooks";
import type { RefObject } from "preact";
import { Button, Icon } from "@mini/kit";
import type { Store } from "../store";
import type { TopItem, TopRoom } from "../topRoom";
import { toBar } from "./ctx";

/** A second press this soon after a row folded was meant for the one that folded, not for the one that took its place. */
const TWICE_MS = 500;
let foldedAt = -Infinity;

const page = () => document.querySelector<HTMLElement>(".dash .scroll");
/** The pointer or the keyboard is on what a new one would push down. */
export function atPage(): boolean {
  const s = page(), on = document.activeElement;
  if (!s) return false;
  if (on && on !== s && s.contains(on)) return true;
  try { return s.matches(":hover"); } catch { return false; }
}

/** What waited comes in by itself once the person is done with the page below it. */
export function useWaiting(team: Pick<TopRoom<unknown, TopItem>, "letIn">, some: boolean): void {
  useEffect(() => {
    if (!some) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = () => { clearTimeout(t); t = setTimeout(() => { if (!atPage()) team.letIn(); }, 0); };
    for (const e of ["pointerover", "pointerout", "focusin", "focusout"]) document.addEventListener(e, look);
    return () => { clearTimeout(t); for (const e of ["pointerover", "pointerout", "focusin", "focusout"]) document.removeEventListener(e, look); };
  }, [team, some]);
}

export function Waits({ words, onShow }: { words: string; onShow: () => void }) {
  return <div class="nt-wait"><Button size="sm" onClick={onShow}><Icon name="up" size={13} /><span class="nt-cut" dir="auto">{words}</span></Button></div>;
}

/** Do something to a row, by its id. When that takes it off the list, the keyboard goes to the one after it, else the one before, else the folded line. `stays`: it does not leave, and keeps the keyboard. */
export type Act = (id: string, run: () => Promise<unknown>, e?: MouseEvent, stays?: boolean) => Promise<void>;

/** `open`: the ids of the rows that stand open. A row carries its id in `data-top`. `goTo` takes the keyboard to one once the page is drawn again. */
export function useRows(store: Store, box: RefObject<HTMLElement>, open: readonly string[]): { act: Act; goTo: (id: string) => void } {
  const [next, setNext] = useState<{ to: string } | null>(null);
  useEffect(() => {
    if (!next) return;
    const at = [...box.current?.querySelectorAll<HTMLElement>("[data-top]") ?? []].find((r) => r.dataset.top === next.to);
    const to = at ?? box.current?.querySelector<HTMLElement>(".nt-fold button");
    if (to) to.focus(); else toBar();
  }, [next]);
  const act: Act = async (id, run, e, stays) => {
    if (e?.detail && performance.now() - foldedAt < TWICE_MS) return;
    // A press in a menu of the row counts as one in the row.
    const on = document.activeElement, held = !!on && (!!box.current?.contains(on) || !!on.closest(".mini-menu"));
    const i = open.indexOf(id), to = stays || i < 0 ? id : open[i + 1] ?? open[i - 1] ?? "";
    const why = await run();
    if (typeof why === "string") { store.say(why, "warn"); return; }
    foldedAt = performance.now();
    if (held) setNext({ to });
  };
  return { act, goTo: (to) => setNext({ to }) };
}
