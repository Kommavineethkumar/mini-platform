// Who to ask about what (whoToAsk.ts has the rules): reading the list of the place in front, keeping it, and writing to the person.
// It is read when something needs it: the command bar opens, somebody is welcomed, or the dialog is up. After that it is kept live.
import { computed, effect, signal, untracked } from "@preact/signals";
import type { CollabScope, MiniEvent } from "@mini/types";
import type { CoreOp } from "@mini/types/coreRoom";
import { api } from "../api/client";
import { readCoreRoom, writeCoreRoom } from "./coreRooms";
import { membersOf } from "./firstDayStore";
import { NotKept, whyNotKept, type Kept } from "./firstStepsStore";
import { PORTAL_APP, bare } from "./inboxLogic";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { CORE } from "./layout";
import type { Member } from "./newHere";
import { PREVIEW } from "./packPreview";
import { placePath } from "./starters";
import { randomWord } from "./starterValues";
import { appById, connection, eventTaps, openView, paletteOpen, toast } from "./store";
import { ASK_ID, askValue, cleanTopics, inOrder, parseAsk, type AskList, type Topic } from "./whoToAsk";

const session = `ask-${randomWord(12)}`;
export const newTopicId = (): string => randomWord(12);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

// ------------------------------------------------------------------ reading

export async function readAsk(scope: CollabScope): Promise<AskList | null> {
  return ((await readCoreRoom(scope, "starters"))?.entries ?? []).flatMap((e) => parseAsk(e) ?? [])[0] ?? null;
}
const placeOf = (scope: CollabScope | null): string | null => (scope?.self && scope.account ? JSON.stringify([scope.account, scope.self.id, scope.key]) : null);
const read = signal<{ place: string; list: AskList | null } | null>(null);
/** The topics of the place in front, by name. Empty until they are read, and where there are none. */
export const asks = computed<Topic[]>(() => { const r = read.value; return r?.list && r.place === placeOf(activeTeamScope.value) ? inOrder(r.list.topics) : []; });

let askedAt = 0, turn = 0;
const AGAIN_MS = 10 * 60_000;
/** Read the list of the place in front. `again`: something changed. */
export async function lookAsk(again = false): Promise<void> {
  const scope = activeTeamScope.peek(), place = placeOf(scope);
  if (!scope || !place || connection.peek() !== "online" || (!again && read.peek()?.place === place && Date.now() - askedAt < AGAIN_MS)) return;
  const mine = ++turn;
  try {
    const list = await readAsk(scope);
    if (mine === turn) { read.value = { place, list }; askedAt = Date.now(); }
  } catch { /* asked again the next time somebody needs it; the dialog says it */ }
}
function onEvent(ev: MiniEvent): void {
  const scope = activeTeamScope.peek();
  if (scope && read.peek()?.place === placeOf(scope) && ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === `${CORE}/starters` && eventIn(ev, scope)) void lookAsk(true);
}
let stops: (() => void)[] | null = null;
/** Once per window. Nothing is read until the command bar is opened in a team's place. */
export function wireAsk(): void {
  if (stops || PREVIEW) return;
  eventTaps.add(onEvent);
  stops = [() => eventTaps.delete(onEvent), effect(() => { if (paletteOpen.value) untracked(() => void lookAsk()); })];
}

/**
 * Whom the list can name: whoever is in the place, and for a project also the rest of its workspace. `whole`: everybody was read, so
 * somebody who is not among them has left. A guest of one project may not read its workspace.
 */
export async function askable(scope: CollabScope): Promise<{ people: Member[]; whole: boolean }> {
  const get = async (path: string) => membersOf(await api.portal<unknown>(scope.account ?? "", "GET", path));
  const paths = [`workspaces/${encodeURIComponent(bare(scope.workspaceId))}/members`, ...(scope.kind === "project" ? [`${placePath(scope)}/members`] : [])];
  const got = await Promise.all(paths.map((p) => get(p).catch(() => null)));
  const me: Member[] = scope.self ? [{ userId: scope.self.id, name: scope.self.name, role: "" }] : [];
  const people = [...new Map([...me, ...got.flatMap((g) => g ?? [])].filter((m) => m.name.trim()).map((m) => [m.userId, m])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return { people, whole: got.every((g) => g !== null) };
}

// ------------------------------------------------------------------ asking

/** Can a message be written from here? Portal has the messages. */
export const canWriteTo = computed(() => connection.value === "online" && appById.value.get(PORTAL_APP)?.enabled === true);
/** Bring up a new message to somebody in Portal. The person writes it and sends it. False when Portal did not open. */
export function writeTo(who: Topic["who"]): boolean {
  if (!canWriteTo.peek()) return false;
  // Portal reads one name. One with a comma in it would read as two, so then it gets the address.
  return openView({ appId: PORTAL_APP, viewId: "main", params: { section: "messages", to: /[,;]/.test(who.name) ? `user:${who.id}` : who.name, at: String(Date.now()) } }) !== null;
}
/** Ask about a topic, by its id. Without Portal here, the list says who it is. */
export async function askAbout(id: string): Promise<boolean> {
  const scope = activeTeamScope.peek();
  if (!scope) return false;
  if (!asks.peek().some((t) => t.id === id)) await lookAsk(true);
  const t = asks.peek().find((x) => x.id === id);
  if (t && t.who.id !== scope.self?.id && writeTo(t.who)) return true;
  openAsk(scope, t?.topic);
  return !!t;
}

// ------------------------------------------------------------------ the list

/** Whose list the dialog shows, and what is looked for in it; null when it is closed. */
export const askSheet = signal<{ scope: CollabScope; find?: string } | null>(null);
export function openAsk(scope = activeTeamScope.peek(), find?: string): void { if (scope?.self) askSheet.value = { scope, ...(find ? { find } : {}) }; }
export const closeAsk = (): void => { askSheet.value = null; };

/** Keep the list; no topics at all takes it away. `was`: the list this was written from. Throws `NotKept` with the reason. */
export async function keepAsk(scope: CollabScope, topics: readonly unknown[], was: AskList | null): Promise<Kept> {
  const clean = cleanTopics(topics), ifSeq = was?.seq ?? 0;
  const op: CoreOp = clean.length ? { op: "set", id: ASK_ID, value: askValue(clean, scope.self?.name || "A teammate"), ifSeq } : { op: "del", id: ASK_ID, ifSeq };
  try {
    const mine = (await writeCoreRoom(scope, "starters", session, [op]))?.applied[0];
    if (!mine) throw new NotKept("A teammate changed this list while you had it open. Save again to put yours in its place, or cancel to leave theirs.");
    void lookAsk(true);
    // Taken away, it counts as not there: Portal puts a list back over 0.
    return { seq: clean.length ? mine.seq : 0, was: was?.value ?? null };
  } catch (e) { throw whyNotKept(e, scope); }
}
/** Put the list back as it was, unless somebody has changed it since. */
export async function undoAsk(scope: CollabScope, kept: Kept, quietly = false): Promise<boolean> {
  try {
    const r = await writeCoreRoom(scope, "starters", session, [kept.was ? { op: "set", id: ASK_ID, value: kept.was, ifSeq: kept.seq } : { op: "del", id: ASK_ID, ifSeq: kept.seq }]);
    if (!quietly) toast(r?.applied.length ? "The list is as it was" : "Somebody has changed the list since, so it stays as it is");
    void lookAsk(true);
    return !!r?.applied.length;
  } catch (e) { if (!quietly) toast(whyNotKept(e, scope).message, { icon: "warn" }); return false; }
}

/** For tests: forget everything this window holds. */
export function resetAskForTests(): void { for (const s of stops ?? []) s(); stops = null; read.value = null; askSheet.value = null; askedAt = 0; turn++; }
