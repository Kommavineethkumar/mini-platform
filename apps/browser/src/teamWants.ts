// "Ask for a page": what somebody looks for goes to the team, and whoever has the page gives it with a press. What is believed is in
// core/teamWants.ts, the room in teamPages.ts, the dialogs in ui/TeamWantDialog.tsx, the list in ui/TeamWants.tsx. What of it somebody
// has seen is kept on their own computer and told to nobody.
import { computed, effect, signal } from "@preact/signals";
import { TEAM_FINDS_MAX, TEAM_WANTS_MAX, cleanWant, findEntryId, mayBeMeant, spentFinds, wantOfFind, type TeamFind, type TeamWant, type TeamWantRow } from "./core/teamWants";
import { teamOffer, type Offer } from "./core/teamPages";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { tabs, uid } from "./state";
import { TEAM_CLOSED, askOfTeam, said, teamHere, teamPagesStatus, teamPlace, teamWants, teamWhy } from "./teamPages";

/** The ask being written, or the person's own being changed. `words`: what they searched the list for already. */
export const teamWantAsk = askOfTeam<{ words: string; row?: TeamWantRow }>();
/** The ask the person has a page for. */
export const teamFindAsk = askOfTeam<{ want: TeamWantRow }>();
const TAKEN_OFF = "Nobody is looking for that any more.";

/** What came of a typed address: what the team would get, or why it cannot go. */
export function typedOffer(typed: string, title = ""): Offer | string {
  const s = typed.trim();
  if (!s) return "Paste the page’s address first.";
  const offer = teamOffer({ url: /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`, title });
  if (offer === "here") return "Only this computer can open that page.";
  return typeof offer === "string" || (!/^https?:/i.test(s) && !/[.:]/.test(new URL(offer.url).host)) ? "That is not the address of a web page." : offer;
}
/** The person's own open tabs that may be what is looked for. Never a private one, one an agent works in, or one that cannot be shared. */
export const tabsFor = (want: string): Tab[] => mayBeMeant(want, tabs.peek().tabs.filter((t) => !t.private && !t.agent && typeof teamOffer(t) === "object"));

// ---------------------------------------------------------------- changing. Each answers why it did not happen, or null.

export async function saveWant(words: string, row?: TeamWantRow): Promise<string | null> {
  const at = teamHere(), want = cleanWant(words), full = `The team is looking for ${TEAM_WANTS_MAX} pages already. Take some off, then ask for this one.`;
  if (!at?.self) return TEAM_CLOSED;
  if (!want) return "Say what you’re looking for first.";
  if (row && !at.room.get(row.id)) return "Somebody took this off the list.";
  if (!row && teamWants.peek().length >= TEAM_WANTS_MAX) return full;
  const id = row?.id ?? `a:${uid("a")}`, value: TeamWant = { v: 1, want, at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try { await at.room.update(id, value); said(at.room, id, row ? "Saved." : "The team can see what you’re looking for."); return null; } catch (e) { return teamWhy(e, "The team was not asked.", full); }
}
/** Take an ask off for everyone, with every page given for it. */
export async function removeWant(row: TeamWantRow): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  const ids = at.room.entries().filter((e) => e.id === row.id || wantOfFind(e.id) === row.id).map((e) => e.id);
  if (!ids.length) return null;
  try { await at.room.batch(ids.map((id) => ({ op: "del", id }))); return null; } catch (e) { return teamWhy(e, "It is still on the list."); }
}
export async function giveFind(want: TeamWantRow, offer: Offer): Promise<string | null> {
  const at = teamHere(), row = teamWants.peek().find((w) => w.id === want.id);
  if (!at?.self) return TEAM_CLOSED;
  if (!row) return TAKEN_OFF;
  const same = row.finds.find((f) => f.url === offer.url);
  if (same) return `${same.mine ? "You" : same.by.name || "A teammate"} gave that page already.`;
  const full = `${row.finds.length} pages were given for this already.`;
  if (row.finds.length >= TEAM_FINDS_MAX) return full;
  const id = findEntryId(row.id, uid("b")), value: TeamFind = { v: 1, url: offer.url, title: offer.title, at: Date.now(), by: { id: at.self.id, name: at.self.name } };
  try { await at.room.update(id, value); said(at.room, id, `Shared with ${row.by.name || "your teammate"} and the team.`); return null; } catch (e) { return teamWhy(e, "The page was not shared.", full); }
}
export async function removeFind(id: string): Promise<string | null> {
  const at = teamHere();
  if (!at) return TEAM_CLOSED;
  if (!at.room.get(id)) return null;
  try { await at.room.remove(id); return null; } catch (e) { return teamWhy(e, "The page is still there."); }
}

// ---------------------------------------------------------------- what is new, kept on this computer

const SEEN_KEY = "browser.teamWantsSeen", SEEN_MAX = 400;
/** Null until it was read, so nothing is called new before that is known. */
const seen = signal<ReadonlySet<string> | null>(null);
/** Pages teammates gave for what the person looks for, and what teammates look for, that the person has not seen on the list. */
export const teamWantNews = computed(() => {
  const known = seen.value, rows = teamWants.value;
  if (!known) return { finds: [], wants: [] };
  return {
    finds: rows.filter((w) => w.mine).flatMap((w) => w.finds.filter((f) => !f.mine && !known.has(f.id))),
    // Somebody who may only look cannot give a page, and what was answered needs nobody.
    wants: teamPlace.value.readOnly ? [] : rows.filter((w) => !w.mine && !w.finds.length && !known.has(w.id)),
  };
});
/** Everything asked for and given is in front of the person now. */
export function seeTeamWants(): void {
  const known = seen.peek() ?? new Set<string>(), fresh = teamWants.peek().flatMap((w) => [w, ...w.finds]).filter((x) => !x.mine && !known.has(x.id)).map((x) => x.id);
  if (!fresh.length) return;
  const next = [...known, ...fresh].slice(-SEEN_MAX);
  seen.value = new Set(next);
  void mini.kv.set(SEEN_KEY, next).catch(() => { /* they are news once more after a restart */ });
}

export function startTeamWants(): () => void {
  void Promise.resolve(mini.kv.get<unknown>(SEEN_KEY)).catch(() => undefined).then((v) => {
    seen.value = new Set([...(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), ...(seen.peek() ?? [])]);
  });
  // My answers to asks that are gone go too, when the list opens.
  return effect(() => {
    if (teamPagesStatus.value !== "ready") return;
    const at = teamHere();
    if (at?.self && at.room.status === "live") for (const id of spentFinds(at.room.entries(), at.self.id, Date.now())) void at.room.remove(id).catch(() => { /* next time */ });
  });
}
