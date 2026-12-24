// The bots that work on lines of messages, for a whole inbox: which take work, what each was given, and where Board says it
// stands. A press gives a line after a few seconds in which it can be taken back. What was given is remembered on this device.
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Address } from "@mini/types";
import { givenOf, givenRecord, newsOf, notesAgain, readGiven, standingOfWork, unfinished, type BotAsk, type BotDesk, type BotLook, type DeskBot, type Given } from "./bots";

export const GIVE_MS = 5_000;
/** How often Board is asked while something is unfinished, beside its own events. */
const LOOK_MS = 15_000;
const SOON_MS = 500;
/** What was given longer ago than this shows only where it was given. */
const MADE_FOR = 14 * 86_400_000;
/** The newest this many tasks are followed. */
const FOLLOWED = 30;

export interface GivenLine { conversation: string; key: string; given: Given; look?: BotLook }
export interface Giving { conversation: string; key: string; name: string }
/** One conversation's part of it. */
export interface BotLines {
  /** Null while it is not known yet. */
  bots: readonly DeskBot[] | null;
  /** The bot one press gives to, once the person has chosen one. */
  usual: DeskBot | null;
  preferred: Address | null;
  /** Other people can read the board it goes on. */
  shared: boolean;
  given: ReadonlyMap<string, Given>;
  look: (task: string) => BotLook | undefined;
  giving: Giving | null;
  /** What was typed for a line that did not get there. */
  typed: Map<string, BotAsk>;
  give: (key: string, ask: BotAsk, task: { title: string; notes: string }) => void;
  undo: () => void;
  /** Closes the news of a line until there is more, or opens it again. */
  see: (key: string, seen: boolean) => void;
  forget: (key: string) => void;
  /** Whether this line may be put forward for a bot: suggestions are on, and it was not turned down. */
  suggests: (key: string) => boolean;
  /** Null when it is queued again, else why not. */
  again?: (key: string, more: string) => Promise<string | null>;
}
export interface Bots {
  lines: (conversation: string) => BotLines;
  /** Everything still going, and news not closed yet, newest first. */
  open: GivenLine[];
  /** What a row of the list says about it, when a bot has something of that conversation. */
  chipOf: (conversation: string) => { kind: "bot"; words: string } | null;
  /** Lines put forward for a bot. Null while there is no bot of the person's own to put them forward for. */
  suggesting: boolean | null;
  /** Other people can read the board it goes on. */
  shared: boolean;
  setSuggesting: (on: boolean) => void;
  /** Turns one line down, or takes that back. */
  turnDown: (key: string, down: boolean) => void;
}

type All = ReadonlyMap<string, ReadonlyMap<string, Given>>;
const NOTHING: ReadonlyMap<string, Given> = new Map();
const EMPTY: All = new Map();
/** What this device remembers with what Board lists. Of two tasks for one line the newer counts. */
function join(own: All, made: All): All {
  if (!made.size) return own;
  const out = new Map(own);
  for (const [conversation, lines] of made) {
    const m = new Map(own.get(conversation) ?? []);
    for (const [key, g] of lines) { const was = m.get(key); if (!was || (was.task !== g.task && was.at < g.at)) m.set(key, g); }
    out.set(conversation, m);
  }
  return out;
}
/** Lines turned down that are remembered, and whether any are put forward at all. */
interface Told { off: boolean; no: readonly string[] }
const ANY: Told = { off: false, no: [] };
const NO_MAX = 200;
const readTold = (x: unknown): Told => { const t = x as { off?: unknown; no?: unknown } | null; return t && typeof t === "object" ? { off: t.off === true, no: Array.isArray(t.no) ? t.no.filter((k): k is string => typeof k === "string") : [] } : ANY; };
const lost = (e: unknown): boolean => /network|timeout|unreachable|offline/i.test(String((e as { code?: unknown })?.code ?? "")) || (e as { status?: number })?.status === 0;

export function useBots({ on, desk, scope, workspace, wroteAt, say }: {
  on: boolean; desk: BotDesk | null; scope: string; workspace: string; say: (words: string) => void;
  /** When the person last wrote in a conversation, 0 when that is not known: a reply drafted before that is news no more. */
  wroteAt?: (conversation: string) => number;
}): Bots {
  const live = on && !!desk;
  const at = useRef({ desk, say });
  at.current = { desk, say };
  const [bots, setBots] = useState<readonly DeskBot[] | null>(null);
  const [preferred, setPreferred] = useState<Address | null>(null);
  const [all, setAll] = useState<All>(EMPTY);
  // What Board says was given, by this inbox or the other one, on any device.
  const [made, setMade] = useState<All>(EMPTY);
  const [looks, setLooks] = useState<ReadonlyMap<string, BotLook>>(new Map());
  const [giving, setGiving] = useState<Giving | null>(null);
  const [told, setTold] = useState<Told | null>(null);
  const typed = useRef(new Map<string, BotAsk>()).current;
  const joined = useMemo(() => join(all, made), [all, made]);
  const known = useRef(joined);
  known.current = joined;
  const seenLooks = useRef(looks);
  seenLooks.current = looks;
  const prefix = `inbox-bots:${scope}/`, prefKey = `inbox-bot:${scope}`, toldKey = `inbox-bot-no:${scope}`, deskKey = desk?.key ?? "";

  // Which bots take work: asked again when the window comes back, since one may have been set up meanwhile.
  useEffect(() => {
    setBots(null); setAll(EMPTY); setMade(EMPTY); setLooks(new Map()); setPreferred(null); setTold(null);
    if (!live) return;
    let here = true;
    const list = () => { at.current.desk?.bots().then((l) => { if (here) setBots(l); }, () => { if (here) setBots((was) => was ?? []); }); };
    list();
    const off = mini.on("visibility", (v) => { if (v) list(); });
    mini.kv.get(prefKey, workspace).then((x) => { if (here && typeof x === "string") setPreferred(x as Address); }).catch(() => {});
    // Until it is known what was turned down, nothing is put forward.
    mini.kv.get(toldKey, workspace).then((x) => { if (here) setTold((was) => was ?? readTold(x)); }, () => { if (here) setTold((was) => was ?? ANY); });
    mini.kv.list(prefix, workspace).then((keys) => Promise.all(keys.map(async (k) => [k.slice(prefix.length), readGiven(await mini.kv.get(k, workspace))] as const)))
      .then((rows) => { if (here) setAll((was) => new Map([...rows.filter(([, m]) => m.size), ...was])); }).catch(() => { /* the work goes on, on Board */ });
    return () => { here = false; off(); };
  }, [live, deskKey, prefix, prefKey, toldKey, workspace]);

  const change = useCallback((conversation: string, f: (m: Map<string, Given>) => void) => {
    const mine = new Map(known.current.get(conversation) ?? []);
    f(mine);
    const next = new Map(known.current);
    if (mine.size) next.set(conversation, mine); else next.delete(conversation);
    known.current = next;
    setAll((was) => { const kept = new Map(was); if (mine.size) kept.set(conversation, mine); else kept.delete(conversation); return kept; });
    const key = `${prefix}${conversation}`;
    (mine.size ? mini.kv.set(key, givenRecord(mine), workspace) : mini.kv.delete(key, workspace)).catch(() => { /* it lasts until the view closes; Board keeps the work */ });
  }, [prefix, workspace]);

  // Where each stands: asked at once, when Board changes, and now and then while one is unfinished.
  const followed = useMemo(() => [...joined.values()].flatMap((m) => [...m.values()]).sort((a, b) => b.at - a.at).slice(0, FOLLOWED), [joined]);
  const read = useRef<(every?: boolean) => void>(() => {});
  const asked = useRef({ turn: 0, last: new Map<string, number>() }).current;
  read.current = (every) => {
    const d = at.current.desk;
    if (!live || !d) return;
    const turn = ++asked.turn;
    for (const g of followed) {
      const was = seenLooks.current.get(g.task);
      if (was && !every && !unfinished(was)) continue;
      d.look(g.task, g.bot).then((l) => l, (e) => ((e as { code?: string })?.code === "not_found" || (e as { status?: number })?.status === 404 ? { state: null, notes: "", report: null, gone: true } as BotLook : null))
        .then((l) => { if (!l || at.current.desk !== d || turn < (asked.last.get(g.task) ?? 0)) return; asked.last.set(g.task, turn); setLooks((m) => new Map(m).set(g.task, l)); });
    }
  };
  // What was given is listed at the start and whenever Board says something changed.
  const listed = useRef(0);
  const list = useRef<() => void>(() => {});
  list.current = () => {
    const d = at.current.desk, turn = ++listed.current;
    if (!live || !d?.made || !bots) return;
    d.made().then((rows) => {
      if (at.current.desk !== d || listed.current !== turn) return;
      const next = new Map<string, Map<string, Given>>();
      for (const t of rows.filter((r) => Date.now() - r.at < MADE_FOR).sort((a, b) => a.at - b.at)) {
        const from = givenOf(t, bots.find((b) => b.address === t.bot)?.name ?? "Your bot");
        if (from) next.set(from.conversation, (next.get(from.conversation) ?? new Map<string, Given>()).set(from.key, from.given));
      }
      setMade(next);
    }, () => { /* what this device remembers still shows */ });
  };
  useEffect(() => { list.current(); }, [live, deskKey, bots]);
  const tasks = followed.map((g) => g.task).join(" ");
  useEffect(() => { read.current(); }, [live, deskKey, tasks]);
  const waiting = live && followed.some((g) => unfinished(looks.get(g.task)));
  useEffect(() => {
    if (!live) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => { list.current(); read.current(true); }, SOON_MS); };
    const offs = [mini.on("portal.event", (e) => { const { action } = e as { action?: unknown }; if (typeof action === "string" && action.startsWith("task.")) soon(); }), mini.on("portal.resync", soon), mini.on("visibility", (v) => { if (v) soon(); })];
    const poll = waiting ? setInterval(() => { if (document.visibilityState !== "hidden") read.current(); }, LOOK_MS) : undefined;
    return () => { clearTimeout(timer); clearInterval(poll); for (const off of offs) off(); };
  }, [live, waiting]);

  // Giving a line: it waits a moment, and goes at once when another is given or the inbox is left or hidden.
  const job = useRef<{ run: () => void; timer: ReturnType<typeof setTimeout> } | null>(null);
  const go = useCallback(() => { const j = job.current; job.current = null; if (j) { clearTimeout(j.timer); j.run(); } }, []);
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === "hidden") go(); };
    document.addEventListener("visibilitychange", hidden);
    window.addEventListener("pagehide", go);
    const off = mini.on("visibility", (v) => { if (!v) go(); });
    return () => { document.removeEventListener("visibilitychange", hidden); window.removeEventListener("pagehide", go); off(); go(); };
  }, [go, deskKey, live]);

  const give = (conversation: string, key: string, ask: BotAsk, task: { title: string; notes: string }) => {
    const d = at.current.desk, bot = bots?.find((b) => b.address === ask.bot);
    if (!d || !bot) return;
    go();
    typed.set(key, ask);
    setPreferred(bot.address);
    mini.kv.set(prefKey, bot.address, workspace).catch(() => {});
    setGiving({ conversation, key, name: bot.name });
    const run = () => {
      setGiving(null);
      d.give({ ...task, bot }).then((id) => {
        typed.delete(key);
        change(conversation, (m) => { m.delete(key); m.set(key, { task: id, bot: bot.address, name: bot.name, job: ask.job, words: ask.words, at: Date.now() }); });
      }, (e: unknown) => at.current.say(lost(e) ? `Mini could not tell whether ${bot.name} got it. Look on Board before you give it again.` : `${bot.name} did not get it. ${(e as Error)?.message ?? ""}`.trim()));
    };
    job.current = { run, timer: setTimeout(go, GIVE_MS) };
  };
  const undo = () => {
    const j = job.current;
    job.current = null;
    if (j) clearTimeout(j.timer);
    // Words that were added open in the form again; without any, one press is still one press.
    if (giving && !typed.get(giving.key)?.more.trim()) typed.delete(giving.key);
    setGiving(null);
  };
  const again = async (conversation: string, key: string, more: string): Promise<string | null> => {
    const d = at.current.desk, g = known.current.get(conversation)?.get(key), l = g && looks.get(g.task), from = l?.state;
    if (!d?.again || !g || !l || (from !== "done" && from !== "failed")) return "It is not waiting for more now.";
    try { await d.again(g.task, notesAgain(l.notes, more), from); } catch (e) { return (e as Error)?.message || "It could not be asked again."; }
    asked.last.set(g.task, ++asked.turn); // an older answer must not bring the last report back
    setLooks((m) => new Map(m).set(g.task, { ...l, state: "queued", error: null }));
    change(conversation, (m) => { const { seen: _, ...rest } = g; m.set(key, { ...rest, at: Date.now() }); });
    return null;
  };

  const tell = (next: Told) => { setTold(next); mini.kv.set(toldKey, { v: 1, ...next }, workspace).catch(() => { /* it lasts until the view closes */ }); };
  const mineToo = !!bots?.some((b) => b.mine);
  const suggests = (key: string) => mineToo && !!told && !told.off && !told.no.includes(key);

  // One deleted on Board, or given to someone else there, is no bot's any more: its line can be given again.
  const heldIn = (conversation: string): ReadonlyMap<string, Given> => {
    const m = joined.get(conversation);
    if (!m) return NOTHING;
    const wrote = wroteAt?.(conversation) ?? 0;
    return new Map([...m].flatMap(([key, g]) => {
      const l = looks.get(g.task), s = standingOfWork(l);
      if (s === "gone") return [];
      // Answered since, here or in the other inbox: the draft waits behind its mark and is not news.
      const over = g.seen === undefined && g.job === "reply" && s === "done" && !!l?.report && Math.max(g.at, l.report.at) < wrote;
      return [[key, over ? { ...g, seen: newsOf(l) } : g] as const];
    }));
  };
  const isMine = (a: Address) => bots?.find((b) => b.address === a)?.mine ?? true;
  const open = [...joined.keys()].flatMap((conversation) => [...heldIn(conversation)].map(([key, given]): GivenLine => { const look = looks.get(given.task); return { conversation, key, given, ...(look ? { look } : {}) }; }))
    .filter((x) => { const s = standingOfWork(x.look); return s !== "gone" && (s === "going" || x.given.seen !== newsOf(x.look)); }).sort((a, b) => b.given.at - a.given.at);
  return {
    open, shared: desk?.shared ?? true,
    suggesting: mineToo && told ? !told.off : null,
    setSuggesting: (yes) => tell({ ...(told ?? ANY), off: !yes }),
    turnDown: (key, down) => { const t = told ?? ANY; tell({ ...t, no: [...t.no.filter((k) => k !== key), ...(down ? [key] : [])].slice(-NO_MAX) }); },
    chipOf: (conversation) => {
      const mine = open.filter((x) => x.conversation === conversation);
      const first = (s: string) => mine.find((x) => standingOfWork(x.look) === s);
      const needs = first("needs") ?? first("failed"), done = first("done"), going = first("going");
      if (needs) return { kind: "bot", words: isMine(needs.given.bot) || standingOfWork(needs.look) === "failed" ? `${needs.given.name} needs you` : `${needs.given.name} waits` };
      if (done) return { kind: "bot", words: `${done.given.name} is done` };
      return going ? { kind: "bot", words: `${going.given.name} is on it` } : null;
    },
    lines: (conversation) => ({
      bots, preferred, shared: desk?.shared ?? true, usual: bots?.find((b) => b.address === preferred) ?? null,
      given: heldIn(conversation), look: (task) => looks.get(task),
      giving: giving?.conversation === conversation ? giving : null, typed, suggests,
      give: (key, ask, task) => give(conversation, key, ask, task), undo,
      see: (key, seen) => change(conversation, (m) => { const g = m.get(key); if (g) { const { seen: _, ...rest } = g; m.set(key, { ...rest, seen: seen ? newsOf(looks.get(g.task)) : "" }); } }),
      forget: (key) => change(conversation, (m) => { m.delete(key); }),
      ...(desk?.again ? { again: (key: string, more: string) => again(conversation, key, more) } : {}),
    }),
  };
}
