// "Move or copy to another workspace" (docs/design/move-work.md), the pure part of the shell's side: where a thing may go, what the window
// says before the press, and the two short lists kept on this device: a move that has not ended, and where what was moved went. The steps
// are frame/moveWorkRun.ts, the window frame/MoveWork.tsx.
import type { Context, ContextsTree } from "@mini/types";
import type { MoveParcel } from "@mini/types/moveWork";
import { sameContext } from "./contextSwitch";
import { type CopyPlace, copyPlaces } from "./placeCopy";
import { canWriteIn } from "./takeTo";

/** A workspace it can go to. `write`: the person can add things for everyone there. */
export interface MovePlace extends CopyPlace { write: boolean }
export interface MovePlaces { from: MovePlace; to: MovePlace[]; /** Workspaces left out, because the thing is an organisation's. */ held: number }

/**
 * Where a thing at `at` may go, or null when this person may not take work out of there: in a team's place that is for who can change
 * things in it, never a viewer or a guest. Their own workspaces let anything go; what is an organisation's stays with it.
 */
export function movePlaces(tree: ContextsTree | null | undefined, at: Context | null | undefined): MovePlaces | null {
  const found = tree && at ? copyPlaces(tree, at) : null;
  if (!tree || !at || !found || !canWriteIn(tree, at)) return null;
  const place = (p: CopyPlace): MovePlace => ({ ...p, write: canWriteIn(tree, p.context) });
  return { from: { ...place(found.from), context: at }, to: found.to.map(place), held: found.held };
}

export const pictureWords = (n: number) => (n === 1 ? "1 picture" : `${n} pictures`);
/** The thing as this workspace can take it: pictures are files, so one with no folder on this computer takes none, and they stay. */
export function forPlace(p: MoveParcel, to: Pick<MovePlace, "name" | "folder"> | undefined): MoveParcel {
  if (!p.pictures?.length || !to || to.folder) return p;
  const { pictures, ...rest } = p, words = pictureWords(pictures.length);
  return { ...rest, mine: (p.mine ?? []).filter((x) => x !== words), stays: [`${words} (${to.name} has no folder on this computer)`, ...p.stays] };
}

const quote = (title: string) => `“${title.length > 48 ? `${title.slice(0, 47).trimEnd()}…` : title}”`;

/** Who has it there, for the choice in the window. */
export const audienceWords = (p: Pick<MovePlace, "name">) => ({ me: "Only me", team: `Everyone in ${p.name}` });
/** What the person should know before the press, the ones that apply. `team`: everyone there will have it. */
export function moveNotes(p: Pick<MoveParcel, "kind" | "shared" | "linksHere" | "copyOnly" | "becomes" | "away">, from: MovePlace, to: MovePlace | undefined, team: boolean): string[] {
  const links = p.linksHere === 1 ? "1 link in it" : `${p.linksHere} links in it`, lead = p.linksHere === 1 ? "leads" : "lead";
  const becomes = team ? p.becomes?.team : p.becomes?.me;
  return [
    ...(to && becomes ? [becomes] : []),
    ...(to && !team ? [to.team ? `Only you see it in ${to.name}${to.write ? ", until you share it there" : ""}.` : "Only you can see it there."] : []),
    ...(p.copyOnly ? [p.copyOnly] : p.away ? [p.away] : p.shared ? [`Moving takes it from everyone in ${from.name}. They can bring it back from Recently deleted.`] : []),
    ...(to && p.linksHere ? [team && !from.team ? `${links} ${lead} to your own things here. ${p.linksHere === 1 ? "It stays" : "They stay"} as plain words, because nobody else can open them.`
      : `${links} still ${lead} to things here${team ? `. Only people who are in ${from.name} too can open ${p.linksHere === 1 ? "it" : "them"}` : ""}.`] : []),
  ];
}
/** Why it can't go to this workspace at all, though the person can: it is for a whole team or not at all, and here that can't be. */
export function closedWords(p: Pick<MoveParcel, "kind" | "onlyTeam" | "notTeam"> | undefined, to: MovePlace | undefined): string | null {
  if (!p?.onlyTeam || !to?.team) return null;
  return p.notTeam ?? (to.write ? null : `You can only look at things in ${to.name}, so this ${p.kind} can’t go there.`);
}
export const heldWords = (from: Pick<MovePlace, "org">) => `What belongs to ${from.org ?? "an organisation"} stays in its workspaces, so your others are not listed.`;
export const doneWords = (title: string, place: string, move: boolean) => `${move ? "Moved" : "Copied"} ${quote(title)} to ${place}.`;
/** It got there and could not leave here: nothing is lost, and nothing is called moved. */
export const bothWords = (title: string, place: string, why: string) => `${quote(title)} is in ${place} now, and still here. ${why}`;
export const followedWords = (title: string, place: string) => `${quote(title)} is in ${place} now.`;

// ---------------------------------------------------------------- kept on this device

export const MOVES_KEY = "mini.moves.v1";
const GOING_MAX = 20, MOVED_MAX = 300;
/** A copy or move that began. It is taken away once it ended, so what is still here was cut off: asked again, the same token makes no second copy. */
export interface Going { token: string; app: string; key: string; mark: string; from: Context; to: Context; team: boolean; /** Where the pictures that came are, by where they were. */ pictures?: Record<string, string> }
/** Where a moved thing is now, for a link that still names the old place. Its name is kept too, since a link in a note is a name. */
export interface Moved { app: string; key: string; title: string; from: Context; to: Context; toKey: string; /** Its parts kept their own keys, so each is found there too. */ parts?: true }
interface Kept { going: Going[]; moved: Moved[] }

const local = typeof localStorage === "undefined" ? undefined : localStorage;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isPlace = (v: unknown): v is Context => isObj(v) && typeof v.workspace === "string";
const texts = (o: Record<string, unknown>, names: readonly string[]) => names.every((n) => typeof o[n] === "string");
export function readMoves(): Kept {
  let v: unknown;
  try { v = JSON.parse(local?.getItem(MOVES_KEY) ?? "null"); } catch { v = null; }
  const list = (x: unknown) => (Array.isArray(x) ? x.filter(isObj) : []);
  if (!isObj(v)) return { going: [], moved: [] };
  return {
    going: list(v.going).filter((g) => texts(g, ["token", "app", "key", "mark"]) && isPlace(g.from) && isPlace(g.to) && (g.pictures === undefined || isObj(g.pictures))) as unknown as Going[],
    moved: list(v.moved).filter((m) => texts(m, ["app", "key", "title", "toKey"]) && isPlace(m.from) && isPlace(m.to)) as unknown as Moved[],
  };
}
function save(k: Kept): void {
  try { local?.setItem(MOVES_KEY, JSON.stringify({ going: k.going.slice(-GOING_MAX), moved: k.moved.slice(-MOVED_MAX) })); } catch { /* storage is off: a move works, and an old link then finds nothing */ }
}

/** The one that was cut off, when this is the same thing, unchanged, to the same place: its token finds the copy that may be there already. */
export const goingAs = (g: Omit<Going, "token" | "pictures">): Going | undefined =>
  readMoves().going.find((x) => x.app === g.app && x.key === g.key && x.mark === g.mark && x.team === g.team && sameContext(x.from, g.from) && sameContext(x.to, g.to));
export function noteGoing(g: Going): void { const k = readMoves(); save({ ...k, going: [...k.going.filter((x) => x.token !== g.token), g] }); }
export function endGoing(token: string): void { const k = readMoves(); if (k.going.some((x) => x.token === token)) save({ ...k, going: k.going.filter((x) => x.token !== token) }); }

const isOld = (m: Moved, app: string, from: Context, key: string) => m.app === app && m.key === key && sameContext(m.from, from);
export function noteMoved(m: Moved): void {
  const k = readMoves();
  // What is at a place now is no longer gone from there: a board that went back is found where it is, and no two places send a link to each other.
  save({ ...k, moved: [...k.moved.filter((x) => !isOld(x, m.app, m.from, m.key) && !isOld(x, m.app, m.to, m.toKey)), m] });
}
export function forgetMoved(app: string, from: Context, key: string): void { const k = readMoves(); save({ ...k, moved: k.moved.filter((x) => !isOld(x, app, from, key)) }); }
const fold = (s: string) => s.replace(/\s+/g, " ").trim().toLocaleLowerCase();
/** Where the thing an app misses at `from` went: by its key, else with what it was a part of, else the last one moved under that name. */
export function movedFrom(app: string, from: Context, what: { key?: string; title?: string; within?: string }): Moved | undefined {
  const { moved } = readMoves(), { key, within } = what;
  if (key) {
    const whole = within ? moved.find((m) => isOld(m, app, from, within)) : undefined;
    return moved.find((m) => isOld(m, app, from, key)) ?? (whole?.parts ? { ...whole, toKey: key } : whole);
  }
  const name = fold(what.title ?? "");
  return name ? [...moved].reverse().find((m) => m.app === app && sameContext(m.from, from) && fold(m.title) === name) : undefined;
}
