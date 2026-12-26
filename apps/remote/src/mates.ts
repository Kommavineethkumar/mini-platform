// "Your team" on the paired phone (docs/design/collaboration-framework.md, "Who is here"): who is here now, and a direct message to
// one of them or to anybody else in the workspace. One who is here can also be asked to look at the shared item in front on the
// computer (state/joinMe.ts there). The pure part that the phone (ui/Mates.tsx) and the computer's shell
// (ui/shell/src/state/phoneMates.ts) share.
//
// The computer publishes it in its Remote state as one more status item (`MATES_STATUS`), so it reaches paired phones and nothing else.
// The phone sends back `focus_app {appId: "core", viewId: "mates", openIfClosed: false, params}`: the host marks it as from a paired
// phone and refuses it from one that may only read. The computer sends the message, with the person's own rights.
import { plain, written } from "./runcard";

export const MATES_STATUS = "core.mates";
export const MATES_VIEW = "mates";
export const MATES_MAX = 60;
export const MATES_TEXT_MAX = 2000;

export interface Mate {
  /** Made up on the computer: nothing of the person's account is in it. */
  id: string;
  name: string;
  /** What they say of themselves, or what they show they have open. */
  line: string;
  here?: true;
  /** They can be asked now to look at `MatesDigest.item`. */
  ask?: true;
  /** The shared item they show they have open, which the computer can open too. */
  at?: { id: string; title: string };
}
/** The shared item in front on the computer. */
export interface MatesItem {
  /** Made up on the computer, so an ask meant for one thing never goes out for another. */
  id: string;
  title: string;
  /** The person keeps what they have open to themselves: asking shows it to the one asked. */
  shows?: true;
}
export interface MatesLast { cmd: string; ok: boolean; say: string }
export interface MatesDigest {
  v: 1;
  /** Made up on the computer for the place in front, so a press meant for one team never reaches another. */
  place: string;
  /** The workspace or project, by name. */
  where: string;
  /** Whoever is here first. The rest come once the phone asked (`look`). */
  people: Mate[];
  /** `some`: only who is here or said something. `all`: everybody the computer could read. `part`: not everybody could be read, or there are more. */
  read: "some" | "all" | "part";
  last: MatesLast | null;
  /** There while somebody can be asked to it. */
  item?: MatesItem;
  /** What those asked have answered: "Ben is coming." */
  heard?: string;
  /** Whom the computer follows now: one of `people`. */
  follows?: string;
}
export type MatesPress = { press: "look" } | { press: "stop" } | { press: "follow"; to: string } | { press: "write"; to: string; text: string } | { press: "ask"; to: string; item: string } | { press: "go"; to: string; item: string };
export type MatesWire = { mates: 1; place: string; /** This press's own id, so a retried or doubled command acts once. */ cmd: string } & MatesPress;

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const id = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export const matesCommand = (params: MatesWire) => ({ op: "focus_app" as const, appId: "core", viewId: MATES_VIEW, openIfClosed: false, target: "host" as const, params });

/** A press read back on the computer. Only this shape; anything else is ignored. */
export function parseMatesWire(raw: unknown): MatesWire | null {
  if (!isObj(raw) || raw.mates !== 1 || !id(raw.place) || !id(raw.cmd)) return null;
  const base = { mates: 1 as const, place: raw.place, cmd: raw.cmd };
  if (raw.press === "look" || raw.press === "stop") return { ...base, press: raw.press };
  if (raw.press === "follow") return id(raw.to) ? { ...base, press: "follow", to: raw.to } : null;
  if (raw.press === "ask" || raw.press === "go") return id(raw.to) && id(raw.item) ? { ...base, press: raw.press, to: raw.to, item: raw.item } : null;
  const text = written(raw.text, MATES_TEXT_MAX);
  return raw.press === "write" && id(raw.to) && text ? { ...base, press: "write", to: raw.to, text } : null;
}

export const matesItem = (d: MatesDigest) => ({ appId: MATES_STATUS, appName: "Your team", icon: "users", mates: d });

/** Read back defensively (it crossed the host and the relay). Null when it is not one. */
export function parseMatesDigest(raw: unknown): MatesDigest | null {
  if (!isObj(raw) || raw.v !== 1 || !id(raw.place)) return null;
  const people = (Array.isArray(raw.people) ? raw.people : []).slice(0, MATES_MAX).flatMap((p): Mate[] => {
    const name = isObj(p) ? plain(p.name, 80) : "", at = isObj(p) && isObj(p.at) ? p.at : null, open = plain(at?.title, 160);
    return name && isObj(p) && id(p.id) ? [{ id: p.id, name, line: plain(p.line, 120), ...(p.here === true ? { here: true as const } : {}), ...(p.ask === true ? { ask: true as const } : {}), ...(at && id(at.id) && open ? { at: { id: at.id, title: open } } : {}) }] : [];
  });
  const l = raw.last, last = isObj(l) && id(l.cmd) ? { cmd: l.cmd, ok: l.ok === true, say: plain(l.say, 200) } : null;
  const it = raw.item, title = isObj(it) ? plain(it.title, 160) : "", heard = plain(raw.heard, 200);
  const item = isObj(it) && id(it.id) && title ? { id: it.id, title, ...(it.shows === true ? { shows: true as const } : {}) } : null;
  return { v: 1, place: raw.place, where: plain(raw.where, 80), people, read: raw.read === "all" || raw.read === "part" ? raw.read : "some", last, ...(item ? { item } : {}), ...(heard ? { heard } : {}), ...(people.some((p) => p.id === raw.follows) ? { follows: raw.follows as string } : {}) };
}

/** "Ben and Priya are here", for the row at rest. */
export function hereSays(people: readonly Mate[]): string {
  const [a, b, ...rest] = people.filter((p) => p.here).map((p) => p.name);
  if (!a) return "Nobody else is here now";
  if (!b) return `${a} is here`;
  return rest.length ? `${a}, ${b} and ${rest.length === 1 ? rest[0] : `${rest.length} more`} are here` : `${a} and ${b} are here`;
}

/** Split the computer's status items into this and the rest. */
export function takeMatesDigest<T>(items: readonly T[]): { digest: MatesDigest | null; rest: T[] } {
  let digest: MatesDigest | null = null;
  const rest: T[] = [];
  for (const it of items) {
    if (isObj(it) && it.appId === MATES_STATUS) { digest ??= parseMatesDigest(it.mates); continue; }
    rest.push(it);
  }
  return { digest, rest };
}
