// "Where did we decide this?" for an agent (docs/design/collaboration-framework.md, "For agents"): what the team decided, said,
// named and planned in the workspace or project the person is in that holds every word asked for. Reads only.
//
// Messages are searched by the Portal, which looks only where the person may read. What nobody can look through for them, because
// they never opened a discussion or the Portal stopped early, is said in `gaps`, so that "I found nothing" is not taken for "nobody said it".
import type { WorkerCtx } from "@mini/sdk/worker";
import { whoText, type Names } from "@mini/sdk/conversations";
import { parseConversation, parseMessage, userAddress, type MailItem } from "@mini/types";
import type { CoreDoc } from "@mini/types/coreRoom";
import { decidedRows, parseEntry, type Actor, type DiscussionEntry } from "@mini/types/discussionIndex";
import { discussionTitle } from "@mini/types/itemDiscussion";
import { parseShelfEntry, type ShelfEntry } from "@mini/types/teamShelf";
import { bounded, coded } from "./core";
import { BOARD, askedPerson, decisionOf, linkTo, orgPath, placeOf, portal, readRoom, teamItems, TEAM_WORDS, words, type Place, type TeamDecision, type TeamItem, type Untrusted } from "./team";

/** `look` and `back`: how many discussions, and messages of each, are read one by one where the Portal cannot search. */
const MAX = { decisions: 10, items: 10, tasks: 10, text: 700, names: 5, look: 20, back: 100 };

export interface FoundItem { app: string; key: string; title: string; link?: string }
export interface FoundDecision extends TeamDecision { item: FoundItem }
export interface FoundMessage {
  text: string; from: string; at: string; seq: number; via?: string; mine?: true;
  /** Somebody marked it as decided. */
  decided?: true;
  /** The item it is about, or the name of the channel it stands in. */
  item?: FoundItem; channel?: string;
}
export interface FoundTask { id: string; title: string; link?: string; column?: string; assignee?: string; at: string; notes?: string }
export interface TeamFound {
  place: { kind: Place["kind"]; name: string }; query: string; person?: string;
  decisions: FoundDecision[]; messages: FoundMessage[]; items: TeamItem[]; tasks: FoundTask[];
  /** There are more of these than this answer holds. */
  more?: ("decisions" | "messages" | "items" | "tasks")[];
  gaps: string[]; note?: string; untrusted: Untrusted;
  /** Only for the launcher's screen, which lists them in place of the gap that names some: discussions the person never opened, newest first. */
  unopened?: { total: number; items: FoundItem[] };
}

const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const iso = (ms: unknown): string => new Date(typeof ms === "number" && Math.abs(ms) <= 8.64e15 ? ms : 0).toISOString();

/** The words asked for. One question is a few words, not a text: longer than the Portal takes is refused here, before anything is read. */
export function askedWords(v: unknown): { query: string; words: string[] } {
  const query = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  if (!query || [...query].length > 200) throw coded("invalid_input", "query must be the words to look for: 1 to 200 characters.");
  return { query, words: [...new Set(query.toLowerCase().split(" "))] };
}
const holds = (ws: readonly string[], ...texts: (string | undefined)[]): boolean => { const all = texts.join("\n").toLowerCase(); return ws.every((w) => all.includes(w)); };

/** A long text cut around the first of the words in it. */
function around(text: string, ws: readonly string[]): string {
  const all = [...text];
  if (all.length <= MAX.text) return text;
  const low = text.toLowerCase(), at = Math.min(...ws.map((w) => low.indexOf(w)).filter((i) => i >= 0), text.length);
  const first = at === text.length ? 0 : Math.max(0, [...text.slice(0, at)].length - Math.floor(MAX.text / 3));
  return `${first ? "…" : ""}${all.slice(first, first + MAX.text).join("").trim()}${first + MAX.text < all.length ? "…" : ""}`;
}

interface Hit { conversation: string; title: string; seq: number; from: string; at: number; text: string; via?: string; cutBefore?: boolean; cutAfter?: boolean }
interface Said { hits: Hit[]; names: Names; more: boolean; gap?: string }

/** Asked of the Portal in one go. Null when it is one from before it could search. */
async function searched(ctx: WorkerCtx, at: Place, query: string, by: string | undefined, limit: number): Promise<Said | null> {
  try {
    const r = await portal<{ matches?: unknown; names?: unknown; more?: unknown; partial?: unknown }>(ctx, "GET", orgPath(at, `conversations/search?q=${enc(query)}&kind=channel&${at.kind}=${enc(at.id)}${by ? `&by=${enc(by)}` : ""}&limit=${limit}`));
    const hits = list(r?.matches).filter((m) => typeof m.conversation === "string" && typeof m.from === "string" && typeof m.text === "string" && Number.isSafeInteger(m.seq)) as unknown as Hit[];
    return { hits, names: (isObj(r?.names) ? r.names : {}) as Names, more: r?.more === true, ...(r?.partial === true ? { gap: "There are too many messages to look through them all, so the oldest were left out." } : {}) };
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null;
    throw e;
  }
}

/** The same from an older Portal: the newest messages of the newest discussions, read one by one. */
async function readThrough(ctx: WorkerCtx, at: Place, mine: readonly MailItem[], ws: readonly string[], by: string | undefined, limit: number): Promise<Said> {
  const look = [...mine].sort((a, b) => b.lastAt - a.lastAt).slice(0, MAX.look), names: Names = {}, hits: Hit[] = [];
  let whole = look.length === mine.length;
  await Promise.all(look.map(async (c) => {
    const path = orgPath(at, `conversations/${enc(c.id)}`);
    const [one, r] = await Promise.all([portal<{ conversation?: unknown }>(ctx, "GET", path), portal<{ messages?: unknown; more?: unknown }>(ctx, "GET", `${path}/messages?limit=${MAX.back}`)]);
    if (r?.more === true) whole = false;
    Object.assign(names, parseConversation(one?.conversation)?.names ?? {});
    for (const m of list(r?.messages).map(parseMessage)) if (m && (!by || m.from === `user:${by}`) && holds(ws, m.subject, m.body.replace(/@\{[^}]*\}/g, " "))) hits.push({ conversation: c.id, title: c.title ?? "", seq: m.seq, from: m.from, at: m.at, text: m.body, ...(m.via ? { via: m.via } : {}) });
  }));
  hits.sort((a, b) => b.at - a.at);
  return { hits: hits.slice(0, limit), names, more: hits.length > limit, ...(whole ? {} : { gap: `This team's Portal is an older one that cannot search messages, so only the last ${MAX.back} messages of the ${MAX.look} newest discussions were looked through.` }) };
}

/** What the launcher's screen already has: where it looks, the two rooms it read, and the person or the app it was narrowed to. */
export interface Narrowed { at: Place; items: Promise<CoreDoc>; shelf: Promise<CoreDoc>; by?: Actor; app?: string }

export async function searchTeam(ctx: WorkerCtx, input: { query?: unknown; person?: unknown; limit?: unknown }, on?: Narrowed): Promise<TeamFound> {
  const { query, words: ws } = askedWords(input.query), limit = bounded(input.limit, 20, 1, 50);
  const at = on?.at ?? await placeOf(ctx), me = at.me.id, one = on?.by ?? await askedPerson(ctx, at, input.person), app = on?.app;
  const gaps: string[] = [], failures: unknown[] = [];
  const part = async <T>(what: string, read: Promise<T>): Promise<T | null> => {
    try { return await read; } catch (e) { failures.push(e); gaps.push(`${what} could not be read: ${(e as Error).message}`); return null; }
  };
  const [talkDoc, shelfDoc, listed, board, asked] = await Promise.all([
    part("The list of discussions", on?.items ?? readRoom(ctx, at, "items")),
    on ? part("The team shelf", on.shelf) : one ? null : part("The team shelf", readRoom(ctx, at, "shelf")),
    part("Which discussions the person is in", portal<{ conversations?: unknown }>(ctx, "GET", orgPath(at, "conversations?kind=channel"))),
    one || (app && app !== BOARD) ? null : part("The task board", portal(ctx, "GET", `${at.kind}s/${enc(at.id)}/board`)),
    part("What the team said", searched(ctx, at, query, one?.id, limit).then((r) => r ?? "older" as const)),
  ]);
  const here = list(listed?.conversations).map(parseConversation).filter((c): c is MailItem => c?.scope.kind === at.kind && c.scope.id === at.id);
  const said = asked === "older" ? listed && await part("What the team said", readThrough(ctx, at, here, ws, one?.id, limit)) : asked;
  if (!talkDoc && !shelfDoc && !board && !said) throw failures[0];

  const talks = (talkDoc?.entries ?? []).map(parseEntry).filter((e): e is DiscussionEntry => e !== null && (!app || e.app === app));
  const byTitle = new Map(talks.map((e) => [discussionTitle(e.app, e.key), e]));
  const itemOf = (e: DiscussionEntry): FoundItem => ({ app: e.app, key: e.key, title: e.title, ...linkTo(at, e) });

  // What it was before counts, so that the old words lead to what holds now. An item's title counts too: "launch date" finds "Friday the 9th" decided on the Launch board, if it also says date.
  const decided = decidedRows(talks).flatMap((e) => e.decided.filter((d) => (!one || d.by.id === one.id) && holds(ws, d.text, d.was?.text, e.title)).map((d) => ({ d, e }))).sort((a, b) => b.d.at - a.d.at);
  const self = userAddress(me) ?? undefined;
  const messages = (said?.hits ?? []).filter((h) => !app || byTitle.has(h.title)).map((h): FoundMessage => {
    const e = byTitle.get(h.title), text = around(words(h.text, said!.names), ws);
    return {
      text: `${h.cutBefore && !text.startsWith("…") ? "…" : ""}${text}${h.cutAfter && !text.endsWith("…") ? "…" : ""}`, from: whoText(h.from, said!.names, self), at: iso(h.at), seq: h.seq,
      ...(h.via ? { via: h.via } : {}), ...(h.from === self ? { mine: true as const } : {}), ...(e?.decided?.some((d) => d.seq === h.seq) ? { decided: true as const } : {}),
      ...(e ? { item: itemOf(e) } : { channel: h.title }),
    };
  });

  const shelf = (shelfDoc?.entries ?? []).map(parseShelfEntry).filter((e): e is ShelfEntry => e !== null && (!app || e.app === app));
  const items = one && !on ? [] : teamItems(shelf, talks, at, "all", one).filter((i) => holds(ws, i.title, i.shelf?.note));
  const columns = new Map((isObj(board?.board) ? list(board.board.columns) : []).map((c) => [c.id, str(c.name)]));
  const tasks = list(board?.tasks).filter((t) => str(t.id) && holds(ws, str(t.title), str(t.notes))).sort((a, b) => Number(b.updatedAt) - Number(a.updatedAt)).map((t): FoundTask => {
    const column = columns.get(t.column), assignee = str(t.assigneeLabel), notes = str(t.notes);
    return { id: String(t.id), title: String(t.title), ...linkTo(at, { app: BOARD, key: `task:${t.id}` }), ...(column ? { column } : {}), ...(assignee ? { assignee: t.assignee === self ? "You" : assignee } : {}), at: iso(t.updatedAt), ...(notes && ws.some((w) => holds([w], notes)) ? { notes: around(notes, ws) } : {}) };
  });

  if (said?.gap) gaps.push(said.gap);
  const joined = new Set(here.map((c) => c.title)), shut = listed ? talks.filter((e) => !joined.has(discussionTitle(e.app, e.key))) : [];
  shut.sort((a, b) => b.lastAt - a.lastAt);
  if (shut.length && !on) {
    const some = shut.slice(0, MAX.names).map((e) => `“${e.title}”`).join(", "), rest = shut.length - MAX.names;
    gaps.push(`${shut.length === 1 ? "One discussion here was" : `${shut.length} discussions here were`} never opened by ${at.me.name}, so what was said there was not searched: ${some}${rest > 0 ? ` and ${rest} more` : ""}.`);
  }
  const over = ([["decisions", decided.length > MAX.decisions], ["messages", said?.more === true], ["items", items.length > MAX.items], ["tasks", tasks.length > MAX.tasks]] as const).filter(([, more]) => more).map(([k]) => k);
  const none = !decided.length && !messages.length && !items.length && !tasks.length;
  return {
    place: { kind: at.kind, name: at.name }, query, ...(one ? { person: one.id === me ? "You" : one.name } : {}),
    decisions: decided.slice(0, MAX.decisions).map(({ d, e }) => ({ ...decisionOf(d, me), item: itemOf(e) })),
    messages, items: items.slice(0, MAX.items), tasks: tasks.slice(0, MAX.tasks), ...(over.length ? { more: over } : {}), gaps,
    ...(none ? { note: ws.length > 1 ? "Nothing holds all of these words. Try fewer, or the words a teammate would have used." : "Nothing holds this word. Try another a teammate would have used." } : {}),
    untrusted: TEAM_WORDS, ...(on && shut.length ? { unopened: { total: shut.length, items: shut.slice(0, MAX.names).map(itemOf) } } : {}),
  };
}
