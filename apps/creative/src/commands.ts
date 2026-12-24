// Session commands (Labs): everything in a session, one key away. K outside a field opens a bar over the board; typing
// finds a command, a card or a person, and plain words become a new card. Mini's own ⌘K stays the shell's palette: this
// bar is the session's, and it reaches only what the session's own buttons and keys already do. This file is the pure
// part: what the bar lists for what is typed, and in which order. CommandBar.tsx draws it and listens for the keys.

import { LABEL_TEXT, LABELS, type Label } from "./model";

/** The same words in More (Session.tsx). */
export const BRING_LABEL = "Bring in from other apps…";
export const COMMANDS_SETTING = "labsCommands";

/** Creative's own `labsCommands` setting; off by default. */
export function commandsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[COMMANDS_SETTING] === true;
}

/** The single keys the lab adds, outside a field. Letters are compared in lower case. */
export const COMMAND_KEYS = {
  /** Open the session's command bar. */
  open: "k",
  /** Raise or lower your hand, while a session runs. */
  hand: "h",
  /** On a card: go to the add field of its lane. */
  add: "n",
} as const;

/** The live reactions in the order the digits 1 to 5 send them; the same order as the live bar's React menu. */
export const REACT_ORDER = ["agree", "applause", "love", "laugh", "unsure"] as const;
export type LiveKind = (typeof REACT_ORDER)[number];
export const REACT_TEXT: Record<LiveKind, { name: string; glyph: string }> = {
  agree: { name: "Agree", glyph: "👍" },
  applause: { name: "Applause", glyph: "👏" },
  love: { name: "Love", glyph: "❤️" },
  laugh: { name: "Laugh", glyph: "😄" },
  unsure: { name: "Not sure", glyph: "🤔" },
};
/** The digit that sends a reaction ("1" Agree … "5" Not sure), or null. */
export function reactOfDigit(key: string): LiveKind | null {
  const i = "12345".indexOf(key);
  return key.length === 1 && i >= 0 ? REACT_ORDER[i] ?? null : null;
}

/** Countdown lengths offered as rows; any other number typed offers that length too. */
export const TIMER_ROWS = [1, 3, 5, 10, 15] as const;
export const TIMER_MAX = 180;

export type CommandGroup = "Add" | "Recent" | "This card" | "Live" | "People" | "Lanes" | "Cards" | "Session";

export interface Command {
  id: string;
  title: string;
  group: CommandGroup;
  icon: string;
  /** A second line, quieter. */
  sub?: string;
  /** The key that does the same outside the bar, as written on the screen ("H", "1", "?"). */
  keys?: string;
  /** More words the search matches. */
  words?: string;
  /** A reaction's picture, drawn in place of the icon. */
  glyph?: string;
  /** A person's colour (the kit presence palette), drawn as a dot in place of the icon; null is me. */
  hue?: number | null;
  run: () => void;
}

export interface CommandCard { id: string; text: string; lane: string; by: string; mine: boolean; label: Label | null }
export interface CommandPerson {
  id: string;
  name: string;
  hue: number | null;
  hand: boolean;
  host: boolean;
  /** The card they are looking at, or else the last card they wrote. */
  at: CommandCard | null;
  looking: boolean;
}

/** What the session is like at the moment the bar is open. */
export interface CommandWorld {
  lanes: readonly { id: string; title: string }[];
  /** Where a new card goes when the words name no lane: the lane of the card that had the keyboard, else the lane shown. */
  addLane: string;
  cards: readonly CommandCard[];
  /** The card that had the keyboard when the bar opened. */
  card: CommandCard | null;
  writable: boolean;
  /** Card reactions (Labs) are on. */
  cardReacts: boolean;
  live: null | {
    running: boolean;
    canStart: boolean;
    canControl: boolean;
    hand: boolean;
    timer: boolean;
    onScreen: string | null;
  };
  /** Everyone here but me. */
  people: readonly CommandPerson[];
  /** Playful sessions (Labs) are on: people can be waved at. */
  wave: boolean;
  copy: boolean;
  showVotes: boolean;
  full: boolean;
  peopleShown: boolean;
  round: null | { on: boolean; minutes: readonly number[] };
}

/** What the rows do. Each is one of the session's own actions; the bar adds none. */
export interface CommandDo {
  add(lane: string, text: string): void;
  goTo(id: string): void;
  goToLane(id: string): void;
  addHere(lane: string): void;
  vote(id: string): void;
  label(id: string, label: Label | null): void;
  move(id: string, lane: string): void;
  edit(id: string): void;
  cardReact(id: string, kind: LiveKind): void;
  react(kind: LiveKind): void;
  hand(up: boolean): void;
  timer(minutes: number): void;
  stopTimer(): void;
  start(): void;
  show(id: string | null): void;
  wave(id: string | null, name: string | null): void;
  /** Show or hide the people list. */
  people(): void;
  /** Show the people list and take the keyboard to it. */
  listPeople(): void;
  /** Open the sheet that brings in things from the other apps (BringIn.tsx). */
  bring(): void;
  copy(): void;
  showVotes(): void;
  board(): void;
  app(): void;
  full(): void;
  keys(): void;
  round(minutes: number): void;
  finishRound(): void;
}

const one = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const minutes = (n: number) => (n === 1 ? "1 minute" : `${n} minutes`);
const laneTitle = (w: CommandWorld, id: string) => w.lanes.find((l) => l.id === id)?.title ?? "";

/** The rows that do not depend on what is typed, in the order the empty bar lists them. */
export function sessionCommands(w: CommandWorld, d: CommandDo): Command[] {
  const out: Command[] = [];
  const c = w.card;
  const live = w.live;
  const running = !!live?.running;

  if (c) {
    const short = one(c.text, 40);
    if (w.writable) {
      out.push({ id: "card.vote", title: c.mine ? "Take back your vote" : "Vote for this card", group: "This card", icon: "star", keys: "V", sub: short, words: "vote like plus one", run: () => d.vote(c.id) });
      out.push({ id: "card.edit", title: "Edit this card", group: "This card", icon: "edit", keys: "E", sub: short, words: "change rewrite text", run: () => d.edit(c.id) });
      out.push({ id: "card.add", title: `Add a card to ${laneTitle(w, c.lane)}`, group: "This card", icon: "plus", keys: "N", words: "new write lane", run: () => d.addHere(c.lane) });
      for (const l of LABELS) {
        if (c.label !== l) out.push({ id: `card.label.${l}`, title: `Label as ${LABEL_TEXT[l]}`, group: "This card", icon: "tag", sub: short, words: "label tag mark", run: () => d.label(c.id, l) });
      }
      if (c.label) out.push({ id: "card.label.none", title: "Take the label off", group: "This card", icon: "tag", sub: short, words: "label remove clear", run: () => d.label(c.id, null) });
      for (const l of w.lanes) {
        if (l.id !== c.lane) out.push({ id: `card.move.${l.id}`, title: `Move to ${l.title}`, group: "This card", icon: "right", sub: short, words: "move lane send", run: () => d.move(c.id, l.id) });
      }
      if (w.cardReacts) {
        for (const k of REACT_ORDER) out.push({ id: `card.react.${k}`, title: `React ${REACT_TEXT[k].name} on this card`, group: "This card", icon: "zap", glyph: REACT_TEXT[k].glyph, sub: short, words: "reaction emoji", run: () => d.cardReact(c.id, k) });
      }
    }
    if (running && live?.canControl) {
      out.push(live.onScreen === c.id
        ? { id: "card.screen.off", title: "Take this card off screen", group: "This card", icon: "eyeoff", sub: short, words: "spotlight stage show everyone", run: () => d.show(null) }
        : { id: "card.screen", title: "Put this card on screen", group: "This card", icon: "eye", sub: short, words: "spotlight stage show everyone", run: () => d.show(c.id) });
    }
  }

  if (live) {
    if (running) {
      for (const [i, k] of REACT_ORDER.entries()) out.push({ id: `live.react.${k}`, title: `React ${REACT_TEXT[k].name}`, group: "Live", icon: "zap", glyph: REACT_TEXT[k].glyph, keys: String(i + 1), words: "reaction emoji everyone send", run: () => d.react(k) });
      out.push({ id: "live.hand", title: live.hand ? "Lower your hand" : "Raise your hand", group: "Live", icon: "hand", keys: "H", words: "hand question speak", run: () => d.hand(!live.hand) });
      if (live.canControl) {
        for (const n of TIMER_ROWS) out.push({ id: `live.timer.${n}`, title: `Timer for ${minutes(n)}`, group: "Live", icon: "clock", words: "timer countdown start minutes", run: () => d.timer(n) });
        if (live.timer) out.push({ id: "live.timer.stop", title: "Stop the timer", group: "Live", icon: "clock", words: "timer countdown clear cancel", run: () => d.stopTimer() });
      }
    } else if (live.canStart && w.writable) {
      out.push({ id: "live.start", title: "Start the session", group: "Live", icon: "play", words: "live begin host", run: () => d.start() });
    }
    if (w.wave && w.people.length > 0) out.push({ id: "live.wave", title: "Wave at everyone", group: "Live", icon: "hand", words: "wave hello hi", run: () => d.wave(null, null) });
  }

  for (const p of w.people) {
    const where = p.at ? `${p.looking ? "Looking at" : "Wrote"} ${one(p.at.text, 36)}` : "Here";
    const at = p.at;
    out.push({ id: `person.${p.id}`, title: p.hand ? `${p.name}, hand up` : p.name, group: "People", icon: "user", hue: p.hue, sub: where, words: `person people go jump ${p.host ? "host" : ""}`,
      run: () => (at ? d.goTo(at.id) : d.listPeople()) });
    if (w.wave) out.push({ id: `person.wave.${p.id}`, title: `Wave at ${p.name}`, group: "People", icon: "hand", hue: p.hue, words: "wave hello hi person", run: () => d.wave(p.id, p.name) });
  }

  for (const l of w.lanes) out.push({ id: `lane.${l.id}`, title: `Go to ${l.title}`, group: "Lanes", icon: "columns", words: "lane jump show", run: () => d.goToLane(l.id) });

  if (live) out.push({ id: "session.people", title: w.peopleShown ? "Hide people" : "Show people", group: "Session", icon: "users", words: "people list who", run: () => d.people() });
  if (w.full) out.push({ id: "session.full", title: "Full view", group: "Session", icon: "window", keys: "F", words: "focus big stage", run: () => d.full() });
  if (w.showVotes) out.push({ id: "session.votes", title: "Show the votes", group: "Session", icon: "eye", words: "votes reveal hidden", run: () => d.showVotes() });
  if (w.round) {
    if (w.round.on) out.push({ id: "session.round.finish", title: "Finish the writing round", group: "Session", icon: "check", words: "round writing end", run: () => d.finishRound() });
    else for (const n of w.round.minutes) out.push({ id: `session.round.${n}`, title: `Writing round for ${minutes(n)}`, group: "Session", icon: "edit", words: "round writing quiet start", run: () => d.round(n) });
  }
  if (w.copy) {
    out.push({ id: "session.copy", title: "Copy summary", group: "Session", icon: "copy", words: "recap clipboard export", run: () => d.copy() });
    out.push({ id: "session.board", title: "Put on a board", group: "Session", icon: "note", words: "canvas send hand off", run: () => d.board() });
    out.push({ id: "session.app", title: "Make an app from this", group: "Session", icon: "puzzle", words: "builder send hand off", run: () => d.app() });
  }
  if (w.writable) out.push({ id: "session.bring", title: BRING_LABEL, group: "Session", icon: "download", keys: "B", words: "add import task board note page tab bookmark browser other apps", run: () => d.bring() });
  if (w.writable) out.push({ id: "session.addfield", title: "Go to the add field", group: "Session", icon: "plus", keys: "/", words: "new card write", run: () => d.addHere(w.addLane) });
  out.push({ id: "session.keys", title: "Keyboard shortcuts", group: "Session", icon: "keyboard", keys: "?", words: "keys help", run: () => d.keys() });
  return out;
}

/** How well a row matches the words typed: lower is better, null is no match. */
function score(cmd: Command, words: readonly string[], q: string): number | null {
  const title = cmd.title.toLowerCase();
  const hay = `${title} ${cmd.group.toLowerCase()} ${cmd.words ?? ""} ${(cmd.sub ?? "").toLowerCase()}`;
  const initials = title.split(/[^a-z0-9]+/).filter(Boolean).map((x) => x[0]).join("");
  if (!words.every((x) => hay.includes(x))) {
    // "ryh" finds "Raise your hand": three letters or more read as a strong hit, two as a weak one.
    const short = q.replace(/\s+/g, "");
    if (short.length < 2 || !initials.startsWith(short)) return null;
    return short.length >= 3 ? 1 : 2;
  }
  if (title.startsWith(q)) return 0;
  if (words.every((x) => title.split(/[^a-z0-9]+/).some((t) => t.startsWith(x)))) return 1;
  return 3;
}

/** The lane named at the start of the words ("risks: the vendor might be late"), and the rest of them. */
export function laneOf(text: string, lanes: readonly { id: string; title: string }[]): { lane: string; text: string } | null {
  const m = /^([^:\n]{2,24}):\s*(\S[\s\S]*)$/.exec(text);
  if (!m) return null;
  const name = (m[1] ?? "").trim().toLowerCase();
  const lane = lanes.find((l) => l.title.toLowerCase() === name) ?? lanes.find((l) => l.title.toLowerCase().startsWith(name));
  return lane ? { lane: lane.id, text: (m[2] ?? "").trim() } : null;
}

const NUMBER = /^(\d{1,3})\s*(m|min|mins|minute|minutes)?$/;

/**
 * Everything the bar lists for what is typed, best first. Empty: the rows used lately, then every row in its group.
 * Words: the rows that match, the cards that hold them, and the words as a new card. "@" lists people.
 */
export function commandsFor(w: CommandWorld, d: CommandDo, query: string, recent: readonly string[] = []): Command[] {
  const all = sessionCommands(w, d);
  const q = query.trim().toLowerCase();
  if (q === "") {
    const byId = new Map(all.map((c) => [c.id, c]));
    const lately = recent.map((id) => byId.get(id)).filter((c): c is Command => c !== undefined).slice(0, 4);
    const seen = new Set(lately.map((c) => c.id));
    return [...lately.map((c) => ({ ...c, group: "Recent" as const })), ...all.filter((c) => !seen.has(c.id) && !c.id.startsWith("person.wave."))];
  }
  if (q.startsWith("@")) {
    const name = q.slice(1).trim();
    return all.filter((c) => c.group === "People" && (name === "" || c.title.toLowerCase().includes(name)));
  }

  const words = q.split(/\s+/).filter(Boolean);
  const rank = new Map(recent.map((id, i) => [id, i]));
  const hits = all
    .map((c, i) => ({ c, i, s: score(c, words, q) }))
    .filter((x): x is { c: Command; i: number; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || (rank.get(a.c.id) ?? 99) - (rank.get(b.c.id) ?? 99) || a.i - b.i);

  // A number is a countdown of that length, for whoever runs the session.
  const n = NUMBER.exec(q);
  const timer: Command[] = [];
  if (n && w.live?.running && w.live.canControl) {
    const m = Number(n[1]);
    if (m >= 1 && m <= TIMER_MAX && !(TIMER_ROWS as readonly number[]).includes(m)) {
      timer.push({ id: `live.timer.${m}`, title: `Timer for ${minutes(m)}`, group: "Live", icon: "clock", run: () => d.timer(m) });
    }
  }

  // The cards that hold every word typed.
  const found: Command[] = w.cards
    .filter((c) => { const t = c.text.toLowerCase(); return words.every((x) => t.includes(x)); })
    .slice(0, 6)
    .map((c) => ({ id: `goto.${c.id}`, title: one(c.text, 60), group: "Cards" as const, icon: "note", sub: `${laneTitle(w, c.lane)} · ${c.by}`, run: () => d.goTo(c.id) }));

  // The words as a new card: in the lane they start with ("Risks: …"), else where the keyboard was.
  const adds: Command[] = [];
  const raw = query.trim();
  const named = w.writable ? laneOf(raw, w.lanes) : null;
  if (w.writable && raw !== "" && !n) {
    const lane = named?.lane ?? w.addLane;
    const text = named?.text ?? raw;
    const other = w.lanes.find((l) => l.id !== lane)?.title;
    adds.push({ id: "add.card", title: `Add “${one(text, 48)}” to ${laneTitle(w, lane)}`, group: "Add", icon: "plus",
      sub: named || !other ? undefined : `Start with “${other}:” to add it there`, run: () => d.add(lane, text) });
  }

  const strong = hits.filter((x) => x.s <= 1).map((x) => x.c);
  const weak = hits.filter((x) => x.s > 1).map((x) => x.c);
  // Several words, or a lane named first, read as a card being written: adding it comes first.
  if (named || words.length >= 3 || strong.length === 0) return [...timer, ...adds, ...strong, ...found, ...weak];
  return [...timer, ...strong, ...adds, ...found, ...weak];
}

/** Which rows the person used last, newest first, kept on this device. */
export const RECENT_KEY = "creative.commands.recent";
export const TOLD_KEY = "creative.commands.told";
export function remembered(store: Pick<Storage, "getItem"> | null, key: string): string[] {
  try {
    const v: unknown = JSON.parse(store?.getItem(key) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 20) : [];
  } catch { return []; }
}
export function remember(store: Pick<Storage, "getItem" | "setItem"> | null, key: string, id: string): string[] {
  const next = [id, ...remembered(store, key).filter((x) => x !== id)].slice(0, 20);
  try { store?.setItem(key, JSON.stringify(next)); } catch { /* a full or closed store: the bar still works */ }
  return next;
}
/** The row's own words for a recent entry: what it did, without the card it did it to. */
export const recentId = (id: string) => (id.startsWith("goto.") || id.startsWith("person.") ? null : id);
