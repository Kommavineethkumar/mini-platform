// "Pick up where you left off" (Labs): the list above the check-in form, and the small hook App.tsx uses. See leftOff.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { bare, personal, type Context, type Draft, type Update } from "./core";
import type { Client } from "./service";
import { localDay, onDay } from "./days";
import { alsoIn, blank, boxFor, fieldLabel, lastOwn, leftItems, putIn, takeBack, type Choice, type Held, type LeftItem } from "./leftOff";

/** Three choices to a row, so a longer list would push the form out of sight. */
const FOLD = 3;
const CHOICES: readonly { value: Choice; label: string }[] = [{ value: "done", label: "Done" }, { value: "keep", label: "Still going" }, { value: "drop", label: "Drop" }];

interface Input {
  on: boolean; ctx: Context; client: Client; feed: Update[] | null; form: Draft;
  /** Changes the draft now, or answers false when it cannot be changed (another project, or a word still being composed). */
  edit(change: (draft: Draft) => Draft): boolean;
}
export interface LeftOffView { items: LeftItem[]; at: number; key: string; held: ReadonlyMap<string, Held>; form: Draft; choose(item: LeftItem, choice: Choice): Said }
/** What a press did, for screen readers; `show` when the row itself does not say it. */
interface Said { text: string; show?: boolean }

/** The signed-in person's id in a shared project. Asked for only while the experiment is on, and again with each reading of the list. */
function useMe(on: boolean, ctx: Context, client: Client, feed: Update[] | null): string | "only-me" | null {
  const [me, setMe] = useState<{ ctx: Context; id: string } | null>(null);
  const shared = !personal(ctx) && !!ctx.project;
  const ask = on && shared && !!feed?.length;
  useEffect(() => {
    if (!ask) { setMe(null); return; }
    let live = true;
    client.request<{ user?: { id?: unknown } }>("GET", "me").then(r => {
      const id = r?.user?.id;
      if (live) setMe(typeof id === "string" && bare(id) ? { ctx, id: bare(id) } : null);
    }, () => { if (live) setMe(null); });
    return () => { live = false; };
  }, [ask, client, ctx, feed]);
  if (!on) return null;
  return shared ? (me?.ctx === ctx ? me.id : null) : "only-me";
}

export function useLeftOff({ on, ctx, client, feed, form, edit }: Input) {
  const me = useMe(on, ctx, client, feed);
  const [, repaint] = useState(0);
  const choices = useRef<{ key: string; items: LeftItem[]; held: Map<string, Held> }>({ key: "", items: [], held: new Map() });
  const postedHere = useRef(new Set<string>());
  const last = on && feed ? lastOwn(feed, me) : null;
  // A check-in posted from this view is not offered back the same day.
  const justPosted = !!last && postedHere.current.has(last.id) && localDay(last.createdAt) === localDay(Date.now());
  const key = last ? JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project, last.id]) : "";
  // While the list or the person is being read again there is no key; the choices wait for it.
  if (key && choices.current.key !== key) choices.current = { key, items: leftItems(last), held: new Map() };
  useEffect(() => { if (!on) choices.current = { key: "", items: [], held: new Map() }; }, [on]);
  // An emptied draft (posted, or cleared by hand) holds none of the lines any more, so they are offered again.
  useEffect(() => {
    const { held } = choices.current;
    if (!blank(form) || ![...held.values()].some(h => h.choice !== "drop")) return;
    for (const [id, h] of held) if (h.choice !== "drop") held.delete(id);
    repaint(n => n + 1);
  }, [form]);

  const choose = (item: LeftItem, choice: Choice): Said => {
    const mine = choices.current;
    if (mine.key !== key || !mine.items.includes(item)) return { text: "" };
    const before = mine.held.get(item.id);
    let said: Said = { text: "" };
    edit(draft => {
      const back = before ? takeBack(draft, item, before) : { draft, left: false };
      if (before?.choice === choice) {
        mine.held.delete(item.id);
        said = !back.left ? { text: "Taken back." } : { show: true, text: before.added.length
          ? "Taken back. A line you have since changed is left as it is." : "Taken back. The line was already in your draft, so it stays." };
        return back.draft;
      }
      const put = putIn(back.draft, item, choice);
      mine.held.set(item.id, put.held);
      said = { text: outcome(item, put.held) };
      return put.draft;
    });
    repaint(n => n + 1);
    return said;
  };
  /** A draft that replaces the whole form keeps the choices already made. */
  const keep = (draft: Draft): Draft => {
    const { held, items } = choices.current;
    return items.reduce((d, item) => {
      const h = held.get(item.id);
      if (!h) return d;
      const put = putIn(d, item, h.choice);
      held.set(item.id, put.held);
      return put.draft;
    }, draft);
  };
  const posted = (id: string) => { postedHere.current.add(id); };
  const view: LeftOffView | null = last && !justPosted && choices.current.items.length
    ? { items: choices.current.items, at: last.createdAt, key, held: choices.current.held, form, choose } : null;
  return { view, keep, posted };
}

function outcome(item: LeftItem, held: Held): string {
  const box = boxFor(item, held.choice);
  if (!box) return "Left out.";
  if (!held.added.length) return `Already in ${fieldLabel[box]}.`;
  return held.choice === "keep" ? `Kept in ${fieldLabel[box]}.` : `Added to ${fieldLabel[box]}.`;
}

export function LeftOffCard({ view }: { view: LeftOffView }) {
  const [all, setAll] = useState(false), [said, setSaid] = useState<Said>({ text: "" });
  const shown = all ? view.items : view.items.slice(0, FOLD), rest = view.items.length - FOLD;
  return <section class="lab-card" aria-labelledby="leftoff-title">
    <div class="lab-head"><h2 id="leftoff-title">Pick up where you left off</h2><span class="muted lab-small">From your last check-in, {onDay(view.at, Date.now())}</span></div>
    <p class="muted lab-small">Nothing is added until you choose. Press a choice again to take it back.</p>
    {(["next", "blockers"] as const).map(from => {
      const items = shown.filter(i => i.from === from);
      return items.length > 0 && <div key={from}>
        <h3 class="lab-sub">{fieldLabel[from]}</h3>
        <ul class="lab-list">{items.map(item => {
          const held = view.held.get(item.id), also = held ? alsoIn(view.form, item, held.choice) : [];
          return <li key={item.id} class="leftoff-row" data-chosen={held?.choice}>
            <div class="lab-text"><span>{item.text}</span>
              {item.more.length > 0 && <span class="muted lab-small lab-more">{item.more.join("\n")}</span>}
              {held && <span class="muted lab-small">{outcome(item, held)}{also.length > 0 && ` This line is also in ${also.map(f => fieldLabel[f]).join(" and ")}.`}</span>}
            </div>
            <div class="leftoff-choices">{CHOICES.map(c =>
              <Button key={c.value} size="sm" label={`${c.label}: ${item.text}`} pressed={held?.choice === c.value} onClick={() => setSaid(view.choose(item, c.value))}>{c.label}</Button>)}
            </div>
          </li>;
        })}</ul>
      </div>;
    })}
    {rest > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={() => setAll(v => !v)}>{all ? "Show fewer" : `Show ${rest} more`}</Button>}
    <p class={said.show ? "muted lab-small" : "sr-only"} aria-live="polite">{said.text}</p>
  </section>;
}
