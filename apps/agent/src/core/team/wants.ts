// Whom a chat's owner asked to take a line of it on. An entry holds two people, a time and which line it is, never the line's words.
// The one who is asked takes the line on like anyone, or says that they can't. docs/design/agent-shared-chats.md
import { checkPart, type Part, partId, partsIn, partsOf } from "./parts";
import { cleanLine, isPerson, type Person, type Row, type SharedChat, type StandItem, whole } from "./shared";

export const WANTS_ROOM = "chat-wants";
const LATEST = 7_258_118_400_000, NAME_CHARS = 80, MOST = 500;

/** `id` is the part's: the shared chat's id, a dash and the line's key. "no" is the word of the one who can't. */
export type Want = { v: 1; id: string; by: Person; at: number } & ({ is: "asked"; to: Person } | { is: "no" });
export const wantId = partId;
export const chatOfWant = (id: string): string => id.slice(0, id.indexOf("-"));

/** Nothing when `value` says who is asked, otherwise what is wrong (for the SDK, never for the screen). */
export function checkWant(id: string, value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return "nobody is asked";
  const { to, is, ...rest } = value as Record<string, unknown>;
  if (checkPart(id, { ...rest, is: "on" }) !== null) return "nobody is asked";
  return is === "asked" ? isPerson(to) && whole(rest.at, 1, LATEST) ? null : "nobody is asked" : is === "no" && to === undefined ? null : "neither asked nor answered";
}

/**
 * What is open, by the line's id. Only the chat's owner asks, and "no" counts from anyone else, each in their own name. A line that
 * someone has needs nobody.
 */
export function wantsOf(rows: readonly Row[], chats: readonly SharedChat[], parts: ReadonlyMap<string, Part>): Map<string, Want> {
  const owners = new Map(chats.map((c) => [c.id, c.by.id])), out = new Map<string, Want>();
  for (const row of rows) {
    if (checkWant(row.id, row.value) !== null) continue;
    const want = row.value as Want, owner = owners.get(chatOfWant(row.id));
    if (owner === undefined || want.by.id !== row.by || parts.has(row.id)) continue;
    if (want.is === "asked" ? owner !== row.by || want.to.id === owner : owner === row.by) continue;
    out.set(row.id, { ...want, at: row.at > 0 && !row.pending ? row.at : want.at });
  }
  return out;
}
/** What this person is asked, the oldest first: someone waits longest for it. */
export const askedOf = (wants: ReadonlyMap<string, Want>, me: string | undefined): (Want & { is: "asked" })[] =>
  [...wants.values()].filter((w): w is Want & { is: "asked" } => w.is === "asked" && w.to.id === me).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));

/** After the owner's update: who is on, or was asked for, a line that is done, gone or worded another way by now. What someone did stays. */
export function overIn(chat: Pick<SharedChat, "id" | "by">, stands: readonly StandItem[] | undefined, parts: readonly Row[], wants: readonly Row[]): { parts: string[]; wants: string[] } {
  const left = new Set((stands ?? []).flatMap((i) => i.state === "done" ? [] : [partId(chat.id, i.text)])), gone = (id: string) => !left.has(id);
  return { parts: partsIn([...partsOf(parts, [chat as SharedChat]).values()].filter((p) => p.is === "on"), chat.id).filter(gone), wants: partsIn(wants, chat.id).filter(gone) };
}

/** What one person's device clears: what they said about chats that are no longer shared. */
export const staleWants = (rows: readonly Row[], chats: readonly SharedChat[], me: string): string[] => {
  const listed = new Set(chats.map((c) => c.id));
  return rows.filter((r) => r.by === me && checkWant(r.id, r.value) === null && !listed.has(chatOfWant(r.id))).map((r) => r.id);
};

/** Someone to ask, and what a list calls them: two people with one name are told apart by their address, which goes nowhere else. */
export interface Mate { person: Person; label: string }
/** Who can be asked, from the portal's list of a workspace's or project's members: nobody who can only look, and not this person. */
export function matesIn(answer: unknown, me: string): Mate[] | null {
  const list = (answer as { members?: unknown } | null)?.members;
  if (!Array.isArray(list)) return null;
  const found = new Map<string, Person & { mail: string }>();
  for (const m of list as (Record<string, unknown> | null)[]) {
    if (!m || typeof m.userId !== "string" || m.userId === me || m.role === "viewer" || m.role === "guest") continue;
    const mail = typeof m.email === "string" ? cleanLine(m.email, NAME_CHARS) : "", name = typeof m.name === "string" ? cleanLine(m.name, NAME_CHARS) : "";
    // Someone without a name is called by it on this screen only: what the team can read says "a teammate".
    const person = { id: m.userId, name: name || "a teammate" };
    if (isPerson(person)) found.set(person.id, { ...person, mail });
    if (found.size === MOST) break;
  }
  const all = [...found.values()], many = (name: string) => name === "a teammate" || all.filter((p) => p.name.toLowerCase() === name.toLowerCase()).length > 1;
  return all.map(({ id, name, mail }) => ({ person: { id, name }, label: many(name) && mail ? name === "a teammate" ? mail : `${name} (${mail})` : name })).sort((a, b) => a.label.localeCompare(b.label));
}
