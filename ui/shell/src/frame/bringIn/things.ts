// What other tools export, on top of the kinds recognise.ts knows: a Trello board, a Google Takeout, a folder of notes, a bank's
// table. `@mini/bring/look` tells them by what is in them, opens ZIPs and folders and lists each thing apart; this puts them in the
// sheet's words. Pure: which app gets what, and never anything out of a file that holds passwords.
import { REFERENCES_TOGETHER, type Taker } from "@mini/bring/kinds";
import type { Thing } from "@mini/bring/look";
import { APP, type AppKey, type FileWords, type Place, vaultPlace } from "./places";

/** The apps whose import opens with files handed to it (`file.bring`, CONTRACT § 5). An app that takes them is added here. */
export const HANDS: readonly AppKey[] = ["notes", "board", "vault", "schedule", "spending", "people", "browser", "flashcards", "cookbook", "belongings", "bills", "trips", "sharedcosts", "habits", "chores", "canvas", "workouts", "watchread", "vehicles", "contacts", "articles", "agent"];

const ICON: Partial<Record<Taker, string>> = {
  notes: "note", board: "list", vault: "key", schedule: "cal", spending: "columns", people: "users", browser: "bookmark", flashcards: "layers", cookbook: "book", belongings: "box",
  reader: "book", bills: "columns", trips: "map", sharedcosts: "users", habits: "check", chores: "check", canvas: "layers", workouts: "zap", watchread: "book", vehicles: "map", contacts: "users", articles: "book", agent: "chat", restore: "history",
};
const hand = (app: AppKey): Place => (app === "vault" ? vaultPlace()
  : { id: "hand", app, will: `${APP[app].name} shows what it found and asks before it adds anything.`, verb: `Continue in ${APP[app].name}`, instead: `Add to ${APP[app].name}` });
/** Reader opens a PDF as it is, and shows what is in a file of references first. */
const takes = (t: Taker, together?: string): boolean => (HANDS as readonly Taker[]).includes(t) || (t === "reader" && together === REFERENCES_TOGETHER);
const RESTORE: Place = { id: "restore", will: "Settings opens it with its password, and shows what is inside before anything comes back.", verb: "Continue in Settings" };
const either = (names: string[]): string => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`);

/**
 * The words and places for one thing, or null when the sheet's own say it as well or better. `alone` is what the sheet would offer
 * for the same file by itself: a copy in the workspace folder stays on offer, except for passwords.
 */
export function wordsForThing({ kind }: Pick<Thing, "kind">, alone?: FileWords): FileWords | null {
  const what = kind.amount ? `${kind.what}, ${kind.amount}` : kind.what;
  const hands = kind.to.flatMap((t): Place[] => (t === "restore" ? [RESTORE] : takes(t, kind.together) ? [hand(t as AppKey)] : []));
  const icon = ICON[kind.to[0] ?? "files"] ?? alone?.icon ?? "file";
  const [keep] = kind.secret ? [] : alone?.places ?? [];
  if (!hands.length) return kind.note && !kind.to.length ? { icon: kind.secret ? "key" : "file", what: `${what}. ${kind.note}`, places: [] } : null;
  if (kind.sure) return { icon, what, places: keep?.id === "keep" ? [...hands, keep] : hands };
  // Not sure: what is safe comes first, and the apps it could be for are named.
  const names = hands.flatMap((p) => (p.app ? [APP[p.app].name] : []));
  if (keep?.id === "keep") return { icon: alone?.icon ?? icon, what, places: [{ ...keep, unsure: true, will: `Mini is not sure which app this is for. ${keep.will}` }, ...hands] };
  const [first, ...rest] = hands;
  return first ? { icon, what, places: [{ ...first, unsure: true, will: `Mini is not sure which app this is for: it could be ${either(names)}. ${first.will}` }, ...rest] } : null;
}

/** What is left of a ZIP or a folder once each thing has its app: said, and left where it is. */
export const leftWords = ({ kind }: Pick<Thing, "kind">): FileWords => ({ icon: "file", what: `${kind.what}${kind.amount ? `, ${kind.amount}` : ""}. No app here takes these, so they stay where they are.`, places: [] });

/** Whether a folder is things to bring in and not a project to work in: what has an app is at least half of what is not a picture. */
export function worthBringing(things: readonly Pick<Thing, "kind" | "count">[]): boolean {
  let known = 0, rest = 0;
  for (const t of things) {
    if (t.kind.what === "Pictures") continue;
    if (t.kind.sure && wordsForThing(t)?.places.length) known += t.count; else rest += t.count;
  }
  return known > 0 && known >= rest;
}
