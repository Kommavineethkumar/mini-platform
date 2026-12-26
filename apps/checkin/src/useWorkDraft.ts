// What somebody wants to show with the check-in they are writing: kept on this device beside the words, and put with the check-in once
// it is posted. The words go first and never wait for it. What could not go stays with that check-in, to try again (ShownWork.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import type { Context, Update } from "./core";
import { wordsIn } from "./highlights";
import { key, type Client } from "./service";
import { cardOf, linesOf, MOST, noRoom, shownId, shownProblem, type LineOf, type Shown, type Thing } from "./workShown";
import type { ShownWork } from "./useShownWork";

/** `line`: the line it is for, empty for the whole check-in. `on`: the check-in it was to go with. `why`: it could not. */
export interface Held { thing: Thing; line: string; on?: string; why?: string }
const asValue = (h: Held) => ({ ...h.thing, on: "draft", said: 0, words: h.line ? wordsIn(h.line) : "", line: h.line, name: "" });
export const heldId = (h: Held): string => shownId(asValue(h), "me");
export function readHeld(value: unknown): Held[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v): Held[] => {
    const h = v as Partial<Held> | null;
    if (!h || typeof h !== "object" || !h.thing || typeof h.thing !== "object" || typeof h.line !== "string" || (h.on !== undefined && typeof h.on !== "string")) return [];
    const one: Held = { thing: h.thing, line: h.line, ...(h.on ? { on: h.on } : {}), ...(typeof h.why === "string" ? { why: h.why } : {}) };
    try { return shownProblem(heldId(one), asValue(one)) ? [] : [one]; } catch { return []; }
  }).slice(0, 2 * MOST);
}

export interface WorkDraft {
  /** Whether something can be put with the check-in that is being written. */
  may: boolean;
  /** What waits for it, with the line each is for while that is still written. */
  list(lines: readonly LineOf[]): Shown[];
  add(line: LineOf | null, thing: Thing): string | null;
  remove(id: string): { back(): void } | null;
  /** The check-in was posted: everything goes with it. */
  send(u: Update): Promise<void>;
  /** A check-in was taken back and its words are in the form again: so is what it showed. */
  takeBack(things: readonly Shown[]): void;
  /** What could not go with a check-in. */
  failed(on: string): readonly Held[];
  again(u: Update, h: Held): Promise<string | null>; drop(h: Held): void;
}

export function useWorkDraft({ ctx, client, work }: { ctx: Context; client: Client; work: ShownWork }): WorkDraft {
  const k = work.me ? key(ctx, `shown-draft:${work.me}`) : "", [state, setState] = useState<{ k: string; held: Held[] } | null>(null);
  const now = useRef<{ k: string; held: Held[] } | null>(null), latest = useRef(work), [going, setGoing] = useState(0);
  latest.current = work;
  const show = (next: { k: string; held: Held[] }) => { now.current = next; setState(next); };
  useEffect(() => {
    if (!k) return;
    let live = true;
    // What cannot be read is no draft: it is written anew with the next thing.
    void client.get<unknown>(k).then(readHeld, () => []).then(held => { if (live) show({ k, held }); });
    return () => { live = false; };
  }, [k, client]);
  const here = state?.k === k && k ? state.held : null;
  const change = (to: (held: Held[]) => Held[]) => {
    const at = now.current;
    if (!at) return;
    const held = to(at.held);
    show({ k: at.k, held });
    void client.set(at.k, held).catch(() => { /* it stays while the app is open */ });
  };
  const waiting = (here ?? []).filter(h => !h.on), same = (h: Held) => heldId(h);
  /** Null once it is with the check-in, and off the list then. */
  const put = async (u: Update, h: Held): Promise<string | null> => {
    const line = h.line ? linesOf(u).find(l => l.words === wordsIn(h.line)) ?? null : null, why = await latest.current.add(u, line, h.thing);
    const id = same(h), gone = !why || why === "That is there already.";
    change(held => gone ? held.filter(x => !(x.on === u.id && same(x) === id)) : held.map(x => x.on === u.id && same(x) === id ? { ...x, why } : x));
    return gone ? null : why;
  };
  return {
    may: !!here && work.ready && work.canWrite,
    list: lines => waiting.map(h => cardOf(heldId(h), h.thing, h.line ? lines.find(l => l.words === wordsIn(h.line))?.line ?? "" : "")),
    add: (line, thing) => {
      const h: Held = { thing, line: line?.line ?? "" }, cards = waiting.map(x => cardOf(heldId(x), x.thing, "")), full = noRoom(cards, thing);
      if (full) return full;
      if (cards.some(c => c.id === heldId(h))) return "That is there already.";
      change(held => [...held, h]);
      return null;
    },
    remove: id => {
      const at = now.current?.held.findIndex(h => !h.on && same(h) === id) ?? -1, had = now.current?.held[at];
      if (!had) return null;
      change(held => held.filter(h => h !== had));
      return { back: () => change(held => held.includes(had) ? held : [...held.slice(0, at), had, ...held.slice(at)]) };
    },
    send: async u => {
      const mine = (now.current?.held ?? []).filter(h => !h.on);
      if (!mine.length) return;
      // Said before the first one goes: closed in the middle, the rest is still known to belong to this check-in.
      change(held => held.map(h => h.on ? h : { ...h, on: u.id }));
      setGoing(n => n + 1);
      try { for (const h of mine) await put(u, { ...h, on: u.id }); } finally { setGoing(n => n - 1); }
    },
    takeBack: things => { if (things.length) change(held => [...held, ...things.map(s => ({ thing: bareThing(s.thing), line: s.line }))]); },
    failed: on => going ? [] : (here ?? []).filter(h => h.on === on),
    again: put, drop: h => change(held => held.filter(x => !(x.on === h.on && same(x) === same(h)))),
  };
}
/** Only what it is, without the check-in it was with. */
const bareThing = (t: Thing): Thing => t.kind === "link" ? { kind: "link", href: t.href, title: t.title } : t.kind === "item" ? { kind: "item", link: t.link, title: t.title } : { kind: "picture", picture: t.picture, title: t.title };
