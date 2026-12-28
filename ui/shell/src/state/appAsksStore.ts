// What people ask of an app that a teammate made with the Builder, from inside Mini (docs/design/builder-team-apps.md, "Asking for a fix
// or a change"): a problem or a change goes on the team's list, in the Builder's own room (sdk/types/appAsks.ts), and to whoever made the
// app as a message. They answer on the same list, and the answer goes to everybody who asked. Someone who may only look sends the message
// alone. Nothing is read until the list is opened.
import { signal } from "@preact/signals";
import type { CollabScope, Context, ContextsTree, MiniEvent } from "@mini/types";
import { APP_ASKS_ROOM, MAX_ASK, appAsksOf, appKey, type AppAsk, type AskEntry, type AskKind, type AskValue, type MakeValue, type WantValue } from "@mini/types/appAsks";
import * as MINI from "@mini/types/appIds";
import type { CoreAnswer } from "@mini/types/coreRoom";
import { HostError, api, explain, req, type ShellApp } from "../api/client";
import { hasLocalHome, madeInBuilder } from "./builderHook";
import { scopeFor } from "./collabScope";
import { readTeamRoom, roomClosed, teamRoomPath } from "./coreRooms";
import { NotKept, whyNotKept } from "./firstStepsStore";
import { bare } from "./inboxLogic";
import { activeTeamScope, eventIn } from "./itemDiscussions";
import { readAnew } from "./sameRead";
import { randomWord } from "./starterValues";
import { appById, contexts, eventTaps, openCore } from "./store";

const ROOM_ID = `${MINI.builder}/${APP_ASKS_ROOM}`;
const session = `app-asks-${randomWord(12)}`;
const enc = encodeURIComponent;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** Can somebody be asked about this app? One made with the Builder, by a person with a team account connected. */
export const canAskAbout = (a: Pick<ShellApp, "id" | "source" | "manifest"> | undefined): boolean => !!a && madeInBuilder(a) && (contexts.value?.accounts.length ?? 0) > 0;
/** The one name for the list, on every way to it. Made on this computer: it is what others ask for. */
export const asksLabel = (appId: string): string => (hasLocalHome(appId) ? "What people ask for…" : "Report a problem or ask for a change…");

/** The dialog, for one app. */
export const appAsksSheet = signal<{ appId: string; name: string } | null>(null);
/** Open the list of an app, here or not here any more: the name is for one that is not. */
export function openAppAsks(appId: string, name = ""): void { appAsksSheet.value = { appId, name: appById.peek().get(appId)?.manifest.name || name || "this app" }; }
export const closeAppAsks = (): void => { appAsksSheet.value = null; };

// ------------------------------------------------------------------ whose app it is, and where people have it

export interface AskedApp {
  appId: string;
  name: string;
  /** The version here. */
  version?: string;
  /** The account it is shared through; the one in front while it is not shared. */
  account: string;
  /** Whoever answers for it. Null: Mini cannot tell. */
  maker: { id: string; name: string } | null;
  /** The person looking is the maker. */
  mine: boolean;
  shared: boolean;
  /** The newest version that people can get. */
  latest?: string;
  /** Every place that this person is in and that has the app. */
  places: CollabScope[];
}
/** The most places that are read for one app. */
const PLACES = 12;
const gone = (e: unknown): boolean => e instanceof HostError && (e.status === 404 || e.code === "not_found");

/** The places of an account where an app is let in, as this person's own list of places has them. */
export function placesOf(tree: ContextsTree | null, account: string, listings: readonly { scopeKind?: unknown; scopeId?: unknown }[]): CollabScope[] {
  const at = tree?.accounts.find((a) => a.id === account), found: Context[] = [], has = (kind: string, id: string) => listings.some((l) => l.scopeKind === kind && bare(String(l.scopeId)) === bare(id));
  for (const o of at?.orgs ?? []) for (const w of o.workspaces) {
    const here = { account, org: o.id, workspace: w.id };
    if (has("workspace", w.id) || has("org", o.id)) found.push(here);
    for (const p of w.projects) if (has("project", p.id)) found.push({ ...here, project: p.id });
  }
  return found.flatMap((active) => { const s = tree && scopeFor({ ...tree, active }, "team"); return s && s.kind !== "personal" && s.capabilities.canRead ? [s] : []; }).slice(0, PLACES);
}
/** Where an ask from here is written: the place in front when it has the app, else the workspace around it, else one that this person may write in. */
export function placeFor(places: readonly CollabScope[], active: CollabScope | null): CollabScope | undefined {
  const near = active && (places.find((p) => p.key === active.key) ?? places.find((p) => p.kind === "workspace" && p.account === active.account && bare(p.workspaceId) === bare(active.workspaceId)));
  return near ?? places.find((p) => p.capabilities.canWrite) ?? places[0];
}

/** Whose app this is, and where people have it. Throws when the Portal does not answer. */
export async function readAskedApp(appId: string, name: string): Promise<AskedApp> {
  const tree = contexts.peek(), front = activeTeamScope.peek(), here = appById.peek().get(appId), local = hasLocalHome(appId);
  const accounts = [...(tree?.accounts ?? [])].sort((a, b) => Number(b.id === front?.account) - Number(a.id === front?.account));
  const app = { appId, name, ...(here ? { version: here.version } : {}) };
  let failed: unknown;
  for (const { id: account } of accounts) {
    try {
      const [pack, versions] = await Promise.all([api.portal<unknown>(account, "GET", `packages/${enc(appId)}`), api.portal<unknown>(account, "GET", `packages/${enc(appId)}/versions`)]);
      if (!isObj(pack)) continue;
      const by = isObj(pack.publisher) ? pack.publisher : {}, id = bare(String(by.id ?? "")), mine = pack.isPublisher === true;
      const listings = rows(isObj(versions) ? versions.versions : null).flatMap((v) => (v.blockedAt ? [] : rows(v.listings))).filter((l) => l.status === "approved"), places = placesOf(tree, account, listings);
      return {
        ...app, account, mine, shared: listings.length > 0, places: places.length ? places : front ? [front] : [],
        maker: id ? { id, name: String(by.name || by.email || "whoever made it") } : null,
        ...(typeof pack.latestVersion === "string" ? { latest: pack.latestVersion } : {}),
      };
    } catch (e) { if (!gone(e)) failed ??= e; }
  }
  if (failed) throw failed;
  return { ...app, account: front?.account ?? "", maker: null, mine: local, shared: false, places: front ? [front] : [] };
}

// ------------------------------------------------------------------ the list

export interface PlacedAsk extends AppAsk { place: CollabScope }
export interface AskList { status: "loading" | "ready" | "failed"; asks: PlacedAsk[] }
/** What people ask of the app whose list is open. */
export const askList = signal<AskList>({ status: "loading", asks: [] });

const sorted = (all: PlacedAsk[]): PlacedAsk[] => {
  const waits = (a: AppAsk) => Number(!a.answer || a.answer.is === "doing");
  return all.sort((a, b) => waits(b) - waits(a) || (waits(a) ? b.wants.length - a.wants.length || b.at - a.at : (b.answer?.at ?? 0) - (a.answer?.at ?? 0)) || a.id.localeCompare(b.id));
};
export async function asksIn(app: Pick<AskedApp, "appId" | "places">): Promise<PlacedAsk[]> {
  let failed: unknown, read = 0;
  const each = await Promise.all(app.places.map(async (place) => {
    try { const all = appAsksOf(await readTeamRoom(place, MINI.builder, APP_ASKS_ROOM), app.appId); read++; return all.map((a): PlacedAsk => ({ ...a, place })); } catch (e) {
      // No longer this person's to see: the other places still are.
      if (!roomClosed(e)) failed ??= e;
      return [];
    }
  }));
  if (failed && !read) throw failed;
  return sorted(each.flat());
}
let turn = 0;
export async function loadAsks(app: AskedApp): Promise<void> {
  const mine = ++turn;
  try { const asks = await asksIn(app); if (mine === turn) askList.value = { status: "ready", asks }; } catch { if (mine === turn) askList.value = { ...askList.peek(), status: "failed" }; }
}
/** Keep the list as the team has it while it is open. Gives the way to stop. */
export function followAsks(app: AskedApp): () => void {
  askList.value = { status: "loading", asks: [] };
  void loadAsks(app);
  let soon: ReturnType<typeof setTimeout> | undefined;
  const tap = (ev: MiniEvent) => {
    const missed = ev.type === "events.lagged" || (ev.type === "portal.resync" && (!ev.account || ev.account === app.account));
    if (!missed && !(ev.type === "portal.collab.ops" && isObj(ev.target) && ev.target.id === ROOM_ID && app.places.some((p) => eventIn(ev, p)))) return;
    clearTimeout(soon);
    soon = setTimeout(() => void loadAsks(app), 80);
  };
  eventTaps.add(tap);
  return () => { eventTaps.delete(tap); clearTimeout(soon); turn++; };
}

// ------------------------------------------------------------------ writing

type Op = { op: "set"; id: string; value: AskValue | WantValue | MakeValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };
const CHANGED = "This was changed in the meantime. Look at it again, then try once more.";
async function write(place: CollabScope, ops: Op[]): Promise<void> {
  const path = teamRoomPath(place, MINI.builder, APP_ASKS_ROOM, "/ops");
  if (!path) throw new NotKept("Mini cannot reach your team right now. Try again when you are connected.");
  try {
    const r = await req<Partial<CoreAnswer> | null>("POST", path, { session, ops }).finally(readAnew);
    if (!r?.applied?.length) throw new NotKept(CHANGED);
  } catch (e) { throw whyNotKept(e, place); }
}
const called = (s: CollabScope): string => s.self?.name || "A teammate";
const me = (s: CollabScope): string => s.self?.id ?? "";

/** What the messages of this list carry, with the app after it. A direct message shows no subject. */
export const ASK_SUBJECT = "mini.app-ask: ";
/** The app that a subject names, or null for any other message. */
export function appAskedAbout(subject: string | undefined): string | null {
  const id = subject?.startsWith(ASK_SUBJECT) ? subject.slice(ASK_SUBJECT.length) : "";
  return /^[a-z0-9.-]{3,100}$/.test(id) ? id : null;
}
/** A direct message from this person. Null when it went, else why not. */
async function message(place: CollabScope, to: string, appId: string, body: string): Promise<string | null> {
  const path = `orgs/${enc(bare(place.orgId ?? ""))}/conversations`, account = place.account ?? "";
  try {
    const dm = await api.portal<{ conversation: { id: string } }>(account, "POST", path, { kind: "dm", members: [`user:${to}`] });
    await api.portal(account, "POST", `${path}/${enc(dm.conversation.id)}/messages`, { body, clientId: `ask-${randomWord(16)}`, subject: `${ASK_SUBJECT}${appId}` });
    return null;
  } catch (e) { return explain(e); }
}
const first = (text: string): string => { const line = text.replace(/\s+/g, " ").trim(), all = [...line]; return all.length > 120 ? `${all.slice(0, 119).join("").trimEnd()}…` : line; };

export interface AskDraft { kind: AskKind; text: string; /** The ask that is asked once more. */ again?: PlacedAsk }
/** What came of it: on the team's list, told to the maker, or both. `why`: the message did not go, the list has it. */
export interface Sent { listed?: { place: CollabScope; id: string }; told: boolean; why?: string }
/** What whoever made the app reads. It comes from the person, so it is written as they would. */
export function askWords(app: Pick<AskedApp, "name" | "version">, d: Pick<AskDraft, "kind" | "text"> & { again?: unknown }): string {
  const lead = d.kind === "problem" ? `${d.again ? "This still happens in" : "Something is wrong in"} ${app.name}${app.version ? ` (version ${app.version})` : ""}` : `${d.again ? "Once more about" : "Could you change something in"} ${app.name}${d.again ? "" : "?"}`;
  return `${lead}${lead.endsWith("?") ? "" : ":"} ${d.text.trim()}`;
}
/** Ask: on the team's list where this person may write, and to whoever made the app in any case. Throws `NotKept` when neither went. */
export async function askApp(app: AskedApp, place: CollabScope | undefined, d: AskDraft): Promise<Sent> {
  const text = [...d.text.trim()].slice(0, MAX_ASK).join(""), at = d.again?.place ?? place;
  if (!at || !text) throw new NotKept(text ? "This app is not shared in any place you are in." : "Write what it is about first.");
  let listed: Sent["listed"];
  if (at.capabilities.canWrite && me(at)) {
    const id = d.again?.id ?? `ask~${randomWord(12).toLowerCase()}~${me(at)}`;
    await write(at, [{ op: "set", id, ifSeq: d.again?.seq ?? 0, value: { v: 1, text, by: called(at), about: { app: app.appId, name: app.name }, ...(d.kind === "problem" ? { kind: "problem" as const } : {}), ...(app.version ? { version: app.version } : {}) } }]);
    listed = { place: at, id };
  }
  if (!app.maker || app.mine) { if (listed) return { listed, told: false }; throw new NotKept("Mini cannot tell who made this app, so there is nobody to send it to."); }
  const why = await message(at, app.maker.id, app.appId, askWords(app, { ...d, text }));
  if (why && !listed) throw new NotKept(why);
  return { ...(listed ? { listed } : {}), told: !why, ...(why ? { why } : {}) };
}
/** Take an ask of one's own back. Gives the way to put it there again. */
export async function takeBack(a: PlacedAsk): Promise<() => Promise<void>> {
  await write(a.place, [{ op: "del", id: a.id, ifSeq: a.seq }]);
  const value: AskValue = { v: 1, text: a.text, by: a.name, about: a.about, ...(a.kind === "problem" ? { kind: "problem" } : {}), ...(a.version ? { version: a.version } : {}) };
  return () => write(a.place, [{ op: "set", id: a.id, value, ifSeq: 0 }]);
}
/** One more person wants it, or no longer. */
export const wantAsk = (a: PlacedAsk, on: boolean): Promise<void> => {
  const id = `want~${a.id}~${me(a.place)}`;
  return write(a.place, [on ? { op: "set", id, value: { v: 1, ask: a.id, by: called(a.place) } } : { op: "del", id }]);
};

export type Answer = { is: "doing" } | { is: "in" } | { is: "no"; why: string };
/** Later than another version, by its numbers. */
const newer = (a: string | undefined, b: string | undefined): boolean => {
  const [x, y] = [a, b].map((v) => (v ?? "").split(".").map(Number));
  if (x.length < 3 || y.length < 3) return false;
  const at = x.findIndex((n, i) => n !== y[i]);
  return at >= 0 && x[at] > y[at];
};
/** What those who asked read. When people cannot get it yet, it says that they get it with the next version. */
export function answerWords(app: Pick<AskedApp, "name" | "latest" | "shared">, a: Pick<AppAsk, "text" | "version" | "kind">, to: { is: "in" } | { is: "no"; why: string }): string {
  if (to.is === "no") return `Not now for ${app.name}: “${first(a.text)}”. ${to.why.trim()}`;
  const next = app.shared && a.version && !newer(app.latest, a.version) ? " You get it with the next version." : "";
  return `${a.kind === "problem" ? "Fixed" : "Done"} in ${app.name}: “${first(a.text)}”.${next}`;
}
/** Everybody who is told of an answer: whoever asked, then those who want it too. */
const TELL = 10;
const askers = (a: PlacedAsk): string[] => [a.by, ...a.wants.map((w) => w.by)].filter((id) => id !== me(a.place)).slice(0, TELL);
/** Tell everybody who asked. Gives how many could not be reached. */
export async function tellAskers(app: AskedApp, a: PlacedAsk, to: { is: "in" } | { is: "no"; why: string }): Promise<{ told: number; missed: number }> {
  const went = await Promise.all(askers(a).map((id) => message(a.place, id, app.appId, answerWords(app, a, to))));
  return { told: went.filter((w) => !w).length, missed: went.filter(Boolean).length };
}
/** Say on the list what becomes of an ask. Only what settles it is sent to those who asked. */
export async function answerAsk(app: AskedApp, a: PlacedAsk, to: Answer): Promise<{ told: number; missed: number }> {
  const version = to.is === "in" && newer(app.latest, a.version) ? app.latest : undefined;
  await write(a.place, [{ op: "set", id: `make~${a.id}~${me(a.place)}`, value: { v: 1, ask: a.id, by: called(a.place), as: appKey(app.appId, me(a.place)), ...(to.is === "in" ? { done: true as const } : to.is === "no" ? { no: to.why.trim() } : {}), ...(version ? { version } : {}) } }]);
  return to.is === "doing" ? { told: 0, missed: 0 } : tellAskers(app, a, to);
}

/** The Builder says that an ask was answered there. What was said is read from the team's list, and goes to those who asked. */
export async function answeredInBuilder(appId: string, ask: string): Promise<{ told: number; missed: number }> {
  const app = await readAskedApp(appId, appById.peek().get(appId)?.manifest.name ?? "your app"), front = activeTeamScope.peek();
  // The Builder writes in the place in front, which may not be one that the app is shared in.
  const places = front && !app.places.some((p) => p.key === front.key) ? [...app.places, front] : app.places;
  const a = (await asksIn({ appId, places })).find((x) => x.id === ask), said = a?.answer;
  if (!a || !said || said.by !== me(a.place) || said.is === "doing") return { told: 0, missed: 0 };
  return tellAskers({ ...app, name: a.about.name }, a, said.is === "in" ? { is: "in" } : { is: "no", why: said.why ?? "" });
}

/** Where the app's own page is, for whoever wants to get the newest version. */
export const openAppPage = (appId: string): void => { closeAppAsks(); openCore("library", "", { appId }); };
