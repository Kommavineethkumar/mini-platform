// "Ready to read", on top of the Read later page: the few pages Mini chose for this time (core/laterReady.ts), each with how long it takes,
// what it is about in its own words, and why it is there. A page is opened, exchanged for another, or left for another day. Nothing
// here says how many wait below, and what was left goes back to the list by itself.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, IconButton, useListMotion } from "@mini/kit";
import { minutesLeftOf } from "../core/laterCopy";
import { packWords, readyAt, whyWords } from "../core/laterReady";
import { isWaiting, minutesWords, type LaterItem } from "../core/readLater";
import { snoozeLabel } from "../core/snooze";
import { laterReady, laterReadyAsk, laterReadyLoaded, passLater, pickLaterNow, readyRows, seeLaterReady } from "../laterReady";
import { readLater, shownName } from "../readLater";
import { visible } from "../pages";
import { SiteTile, placeOf } from "./common";
import { focusFell } from "./focusFell";
import "./LaterReady.css";

/** With fewer pages than this there is nothing to choose from, and the list itself is short enough. */
export const READY_OFFER_FROM = 4;

/** The way in, beside the list's other choices, for whoever does not have it yet. */
export function LaterReadyOffer() {
  if (!laterReadyLoaded.value || laterReady.value || readLater.value.items.filter(isWaiting).length < READY_OFFER_FROM) return null;
  return <Button size="sm" kind="ghost" icon="clock" onClick={() => { laterReadyAsk.value = true; }}>Have a few ready each morning…</Button>;
}

export function LaterReadyList({ onOpen, onMark, onSaid, onProblem, menu }: {
  onOpen(x: LaterItem): void; onMark(x: LaterItem): void;
  /** Say what was done, with the way back. */ onSaid(text: string, undo: () => Promise<unknown>): void;
  onProblem(text: string): void;
  /** The row's own menu, as on the list below. */ menu(x: LaterItem, e: MouseEvent): void;
}) {
  const s = laterReady.value, rows = readyRows.value, now = Date.now();
  const [busy, setBusy] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null), head = useRef<HTMLHeadingElement>(null);
  useListMotion(list, rows.map((r) => r.item.id), { ready: true, view: String(s?.pack?.at ?? 0) });
  const inFront = visible.value && !!s?.pack && !(s.pack.seen && !s.pack.tell && !s.unopened);
  useEffect(() => { if (inFront) void seeLaterReady(); }, [inFront, s?.pack?.at]);
  // A row that goes takes its buttons with it: the keyboard goes on to the page now in its place.
  const gone = useRef<number>();
  useLayoutEffect(() => {
    const at = gone.current;
    if (at === undefined) return;
    gone.current = undefined;
    if (!focusFell()) return;
    const left = list.current?.querySelectorAll<HTMLElement>(".lnk") ?? [];
    (left[Math.min(at, left.length - 1)] ?? head.current)?.focus({ preventScroll: true });
  }, [rows.map((r) => r.item.id).join("\n")]);
  // Set up a moment ago: the button that asked is gone, and the keyboard goes on to what took its place.
  const on = !!s, wasOn = useRef(on), asking = laterReadyAsk.value;
  useEffect(() => {
    if (on === wasOn.current || asking) return;
    wasOn.current = on;
    if (!on) return;
    const t = setTimeout(() => head.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(t);
  }, [on, asking]);
  if (!s) return null;
  const run = async (what: string, work: () => Promise<void>, sorry: string) => {
    if (busy) return;
    setBusy(what);
    try { await work(); } catch { gone.current = undefined; onProblem(sorry); } finally { setBusy(null); }
  };
  const pickNow = () => run("now", async () => { if (!(await pickLaterNow())) onProblem("None of your saved pages could be made ready just now."); }, "Couldn’t choose pages just now. Try again.");
  const pass = (x: LaterItem, at: number, swap: boolean) => run(x.id, async () => {
    gone.current = at;
    const undo = await passLater(x.id, swap);
    if (undo) onSaid(swap ? "Here is another one instead." : "Left for another day. It’s still on Read later.", undo);
    else { gone.current = undefined; onProblem("There is no other page that can be ready now."); }
  }, "That was not saved. Try again.");
  return (
    <section class="lr" aria-labelledby="lr-title" aria-busy={busy === "now"}>
      <div class="lr-head">
        <h2 id="lr-title" ref={head} tabIndex={-1}>Ready to read</h2>
        {rows.length > 0 && <span class="lr-sum">{packWords(rows.map((r) => r.item))}</span>}
        <span class="lr-gap" />
        <Button size="sm" kind="ghost" icon="clock" label="When pages are ready" title="When pages are ready" onClick={() => { laterReadyAsk.value = true; }}>{`Next: ${snoozeLabel(readyAt(s), now)}`}</Button>
      </div>
      {rows.length > 0 ? (
        <ul ref={list} class="lr-rows" aria-label="Ready to read">
          {rows.map(({ pick, item: x }, at) => {
            const name = shownName(x), left = minutesLeftOf(x), long = left ? `${left} min left` : minutesWords(x.minutes);
            return (
              <li class="lr-row" key={x.id} data-flip-key={x.id}>
                <SiteTile url={x.url} title={name} />
                <button type="button" class="lnk" onClick={() => onOpen(x)} onContextMenu={(e) => { e.preventDefault(); menu(x, e); }}>
                  <span class="lr-ti" dir="auto">{name}</span>
                  {pick.about && <span class="lr-about" dir="auto">{pick.about}</span>}
                  <span class="lr-meta"><Facts of={[long && <strong>{long}</strong>, placeOf(x.url, name), whyWords(pick.why, x, now)]} /></span>
                </button>
                <span class="lr-acts">
                  <Button size="sm" kind="ghost" icon="sync" label={`Show another page instead of ${name}`} title="Another one instead" disabled={!!busy} onClick={() => void pass(x, at, true)}><span class="lr-word">Swap</span></Button>
                  <Button size="sm" kind="ghost" icon="x" label={`Leave ${name} for another day`} title="Not today" disabled={!!busy} onClick={() => void pass(x, at, false)}><span class="lr-word">Not today</span></Button>
                  <IconButton icon="check" size={14} label={`Mark as read: ${name}`} title="Mark as read" disabled={!!busy} onClick={() => { gone.current = at; onMark(x); }} />
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div class="lr-none">
          <span role="status">{busy === "now" ? "Choosing a few pages…" : s.pack ? "That’s all for now." : "The first ones come at the time you set."}</span>
          <Button size="sm" disabled={!!busy} onClick={() => void pickNow()}>Choose some now</Button>
        </div>
      )}
    </section>
  );
}

function Facts({ of }: { of: ComponentChildren[] }) {
  return <>{of.filter(Boolean).map((x, i) => <>{i > 0 && " · "}{x}</>)}</>;
}
