// `mini.appPins` (CONTRACT § 5, "Lists and numbers on a project's page"; docs/design/made-app-pins.md): a list or a number from an app
// the team made, on a project's page. A pin is kept in the app's own room `<key>.pins`, in the workspace that its records are shared
// with, and says what to show and nothing from a record. So the Portal holds the pins to the app's own levels, as it does the records:
// somebody who does not see the records is not given the pin, and is not told of it here. What it shows is worked out in this window from
// the records themselves, all of them, with the person's own access. Only the app in `PAGES` is answered, for a project of the person's.
import { isArchived } from "@mini/types/archivedRecords";
import * as MINI from "@mini/types/appIds";
import { APP_PINS, NO_APP_PINS, type AppPin, type AppPinChanged, type AppPinsRead, type PinApp, type PinWhat } from "@mini/types/appPins";
import type { Context } from "@mini/types";
import { req } from "../api/client";
import { handleCentrally, post, type FrameCtx } from "../frame/bridge";
import { isAway, listOf, lookOnlyAt, mayWriteIn, placeAt, read, roomOf, session, sharedHere, tell, wireAppRecords, type List, type Place, type Shared } from "./appRecords";
import { settled, toRecord } from "./appRecordsModel";
import { scopeFor } from "./collabScope";
import { roomClosed, teamRoomPath, type CoreAnswer } from "./coreRooms";
import { capital, pinId, pinLabel, pinNow, pinOffers, pinSays, pinValue, readPin, samePin, type PinRecord } from "./projectPinsModel";
import { contexts } from "./store";

/** The app of Mini that has the projects' pages. */
const PAGES: ReadonlySet<string> = new Set([MINI.portal]);
const PINS = "*pins", LANES = 6;

interface Page { place: Place; project: string; /** This person may change what is on the page. */ mayPin: boolean }
/** Null for what is no project of a team that this person is in. */
function pageAt(appId: string, at: Context): Page | null {
  const tree = contexts.peek(), place = PAGES.has(appId) && at.account && at.project ? placeAt(at, appId) : null;
  const scope = place && tree ? scopeFor({ ...tree, active: { ...place.context, project: at.project } }) : null;
  // An id that is no project of this person's: an account that is offline would let it pass.
  const theirs = tree?.accounts.find((a) => a.id === at.account)?.orgs.find((o) => o.id === at.org)?.workspaces.find((w) => w.id === at.workspace)?.projects.some((p) => p.id === at.project);
  return place && theirs && at.project && scope?.kind === "project" && scope.capabilities.canRead ? { place, project: at.project, mayPin: scope.capabilities.canWrite } : null;
}

interface Source { app: string; appName: string; kinds: Shared[]; pins: List }
/** What the app follows through its stages comes first: that is what the app is about, whatever order it declares things in. */
const offersOf = (s: Source) => { const of = s.kinds.map((k) => pinOffers(k.kind)), led = (o: (typeof of)[number]) => o.some((x) => x.show === "open"); return [...of.filter(led), ...of.filter((o) => !led(o))].flat(); };
/** The apps that share records here, with the room of their pins read. Those whose records are not for this person are left out. */
async function sourcesIn(place: Place, all: readonly Shared[]): Promise<Source[]> {
  const byApp = new Map<string, Source>();
  for (const s of all) {
    const have = byApp.get(s.kind.app);
    if (have) have.kinds.push(s); else byApp.set(s.kind.app, { app: s.kind.app, appName: s.kind.appName, kinds: [s], pins: roomOf(place.scope, s.kind.app, `${s.key}.pins`, PINS) });
  }
  await inTurn([...byApp.values()].map((s) => s.pins));
  return [...byApp.values()].filter((s) => s.pins.state !== "unshared");
}
async function inTurn(lists: readonly List[]): Promise<void> {
  const queue = [...new Set(lists)].filter((l) => l.state !== "ready");
  await Promise.all(Array.from({ length: LANES }, async () => { for (let l = queue.shift(); l; l = queue.shift()) await read(l); }));
}
const neverRead = (l: List): boolean => l.state === "new" || (l.state === "offline" && !l.head);

/** What is on the page, the first one put there first. */
const pinned = (sources: readonly Source[], project: string) => sources
  .flatMap((s) => [...s.pins.entries.values()].flatMap((e) => { const what = readPin(s.app, project, e); return what ? [{ source: s, entry: e, what }] : []; }))
  .sort((a, b) => a.entry.at - b.entry.at || (a.entry.id < b.entry.id ? -1 : 1)).slice(0, APP_PINS.pins);

const recordsOf = (list: List, shared: Shared): PinRecord[] => [...list.entries.values()].filter((e) => !isArchived(e.value)).flatMap((e) => {
  const now = settled(e, shared), r = toRecord(shared.kind, now), added = (now.value as { createdAt?: unknown } | null)?.createdAt;
  return r ? [{ ...r, at: typeof added === "number" && Number.isFinite(added) ? added : e.at }] : [];
});

export async function readPins(ctx: FrameCtx, at: Context): Promise<AppPinsRead> {
  const page = pageAt(ctx.appId, at);
  if (!page) return { ...NO_APP_PINS, state: "none" };
  const { place, project } = page;
  lookOnlyAt(ctx, place.context);
  const shared = await sharedHere(place);
  if (!shared) return NO_APP_PINS;
  const sources = await sourcesIn(place, shared), here = pinned(sources, project), on = here.flatMap(({ source, what, entry }) => {
    const kind = source.kinds.find((k) => k.kind.table === what.table), now = kind && pinNow(what, kind);
    return [{ source, what, entry, kind, now, list: kind && now ? listOf(place.scope, kind) : null }];
  });
  const lists = on.flatMap((p) => p.list ?? []);
  // Told of from here on, so that what changes while the records are read is not missed.
  lookOnlyAt(ctx, place.context, [...sources.map((s) => s.pins), ...lists]);
  await inTurn(lists);
  if (sources.length && sources.every((s) => neverRead(s.pins))) return NO_APP_PINS;
  const time = new Date(), away = isAway(place.scope), mayAt = (s: Source) => page.mayPin && mayWriteIn(s.pins);
  return {
    state: "ready",
    pins: on.flatMap(({ source, what, entry, kind, now, list }): AppPin[] => {
      const mine = mayAt(source) && (source.pins.can !== "add" || entry.by === place.scope.self?.id), base = { ...what, id: entry.id, appName: source.appName, ...(mine ? { mine: true as const } : {}) };
      if (!kind || !now || !list) return [{ ...base, label: kind ? capital(kind.kind.many) : source.appName, many: kind?.kind.many ?? "", state: "gone", value: 0 }];
      const { label, many } = { label: pinLabel(now, kind.kind), many: kind.kind.many };
      if (list.state === "unshared") return [];
      if (neverRead(list)) return [{ ...base, ...now, label, many, state: "failed", value: 0 }];
      return [{ ...base, ...now, label, many, state: list.state === "ready" && !away ? "ready" : "offline", ...pinSays(now, kind.kind, recordsOf(list, kind), time) }];
    }),
    apps: sources.filter(mayAt).map((s): PinApp => ({ app: s.app, appName: s.appName, offers: offersOf(s).slice(0, APP_PINS.offers).map((o) => (on.some((p) => p.now && samePin(p.now, o)) ? { ...o, on: true as const } : o)) })),
  };
}

export async function changePins(appId: string, at: Context, change: { add?: PinWhat; remove?: { app: string; id: string } }): Promise<AppPinChanged> {
  const no = (says: string): AppPinChanged => ({ ok: false, says }), page = pageAt(appId, at), app = change.add?.app ?? change.remove?.app;
  if (!page || !app) return no("This project could not be found. Nothing was changed.");
  if (!page.mayPin) return no("You can look at this project, not change it.");
  const { place, project } = page, all = await sharedHere(place, true), sources = all && (await sourcesIn(place, all)), source = sources?.find((s) => s.app === app);
  if (!sources || (source && source.pins.state !== "ready")) return no("The workspace could not be reached. Nothing was changed.");
  if (!source) return no("That app does not share its records with you here any more.");
  if (!mayWriteIn(source.pins)) return no(`You can look at the records of ${source.appName}, not put them on a page.`);
  let op: Record<string, unknown>;
  if (change.add) {
    const add = change.add, kind = source.kinds.find((k) => k.kind.table === add.table), id = pinId(project, add), here = pinned(sources, project);
    if (!kind || !pinOffers(kind.kind).some((o) => samePin(o, add))) return no(`${source.appName} has nothing like that any more.`);
    if (source.pins.entries.has(id)) return { ok: true };
    if (here.length >= APP_PINS.pins) return no(`A project’s page has room for ${APP_PINS.pins} of these. Take one off first.`);
    op = { op: "set", id, value: pinValue(project, add) };
  } else {
    const id = change.remove?.id ?? "", entry = source.pins.entries.get(id);
    // Somebody took it off a moment ago.
    if (!entry || !readPin(app, project, entry)) return { ok: true };
    op = { op: "del", id };
  }
  const path = teamRoomPath(place.scope, app, source.pins.room, "/ops");
  if (!path) return no("The workspace could not be reached. Nothing was changed.");
  try {
    const r = await req<Partial<CoreAnswer> | null>("POST", path, { session, ops: [op] });
    if (!Array.isArray(r?.applied) || !r.applied.length) return no(Array.isArray(r?.rejected) && r.rejected[0]?.code === "not_yours" ? "A teammate put this here. They can take it off, or somebody who may change every record." : "It could not be changed. Try again.");
  } catch (e) {
    return no(roomClosed(e) ? `You can look at the records of ${source.appName}, not put them on a page.` : "The workspace could not be reached. Nothing was changed.");
  }
  await read(source.pins);
  tell(source.pins);
  return { ok: true };
}

let wired = false;
/** Idempotent. */
export function wireProjectPins(): void {
  if (wired) return;
  wired = true;
  wireAppRecords();
  handleCentrally("appPins.read", (ctx, msg) => { void readPins(ctx, msg.context).catch(() => NO_APP_PINS).then((answer) => post(ctx, { type: "appPins.read.result", re: msg.id, read: answer })); });
  handleCentrally("appPins.change", (ctx, msg) => {
    void changePins(ctx.appId, msg.context, msg).catch((): AppPinChanged => ({ ok: false, says: "It could not be changed. Try again." })).then((answer) => post(ctx, { type: "appPins.change.result", re: msg.id, answer }));
  });
}
