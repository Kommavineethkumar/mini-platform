// Building one app together (docs/design/builder-team-apps.md, "Building it together"): each person makes it in their own Builder, and the
// team keeps the one that they have in common. What someone changed is there for the others to see at once, and is in that app only once
// someone adds it. An addition says which version it was made from: where another one came first, nothing is written, and the person brings
// that one into theirs before they add.
//
// Each app has a room of its own. `head` says which version is the newest and who added it, and is only ever moved on from the version that
// the writer saw. The versions themselves never change: each names the one before it, so an entry that no head leads to counts for nothing.
// What someone has not added yet is one entry of theirs. The pages are there in pieces (teamPages.ts).
//
// Everything read here was written by someone else: each entry is checked, and one that is not under its writer's own name is left out.
import type { CollabRoom, CollabRoomOptions, MiniCollab } from "@mini/sdk";
import type { CollabEntry } from "@mini/types";
import { snapshotSha } from "./app/history";
import { sanitize } from "./app/sanitize";
import { TEAM_KEY } from "./teamBase";
import { ENTRY_MOST, isPiece, isSha, loaded, type Piece, readNumber, readSent, type SentPage, sent, type TeamPage, wholePage } from "./teamPages";
import type { TeamApp } from "./teamApps";
import { clearRoom, isRecord, line, ownerOf, slugOf } from "./teamText";

/** The most that an entry says about what was changed. */
export const MAX_BUILD_NOTE = 300;
/** How many of the newest versions keep their page, for those who are still on one of them, and how many are listed. */
const PAGES_KEPT = 5, VERSIONS_LISTED = 40;
/** How many of the others' changes one version says it has. */
const MAX_HAS = 12;

interface Who { by: string; face?: string; mine: boolean }
/** A version of the app that they build together. */
export interface BuildVersion extends Who {
  n: number;
  owner: string;
  version: string;
  /** What was asked for in it. */
  note: string;
  at: number;
  /** The changes of others that are in it whole, by the version that each of them had. */
  has: readonly string[];
  /** Whoever added it kept their own in a place where somebody else had changed the same. */
  left?: true;
  /** It is what someone else made, as whoever added it says. */
  of?: string;
}
/** What someone made and nobody has added yet. `n`: the version that they made it from. */
export interface BuildChange extends Who { owner: string; n: number; version: string; note: string; at: number }
export interface Builder { id: string; by: string; hue: number; /** What they are asking for at this moment. */ doing?: string }

export interface TeamBuild {
  key: string;
  canWrite(): boolean;
  offline(): boolean;
  /** The newest version first. None: they do not build it together any more. */
  versions(): BuildVersion[];
  /** What the others made and is not in the app yet, newest first. */
  changes(): BuildChange[];
  /** What this person made and the others can see. */
  own(): BuildChange | undefined;
  /** Who else has the app open to build it now. */
  here(): Builder[];
  page(of: BuildVersion | BuildChange): Promise<TeamPage>;
  /** Shows the others what this person made from version `n`; null once there is nothing that the app does not have. */
  share(change: { n: number; note: string; page: TeamPage } | null): Promise<void>;
  /** Adds a page, made from version `after`, as the next version. Answers "late" where someone was first: then nothing was written. */
  add(next: { after: number; note: string; page: TeamPage; has?: readonly string[]; left?: boolean; of?: string }): Promise<BuildVersion | "late">;
  /** People use a version of this app already, as its maker's Builder says. A change is then told by what it means for them. */
  used(): boolean;
  /** Leaves that for the others. Only the maker's Builder knows, so from anyone else it is not written, and does not count. */
  setUsed(): Promise<void>;
  /** Tells the others what is being made now. It is never kept. */
  doing(ask: string | null): void;
  onChange(f: () => void): () => void;
  close(): void;
}

interface HeadValue { v: 1; n: number; owner: string }
interface VersionValue extends SentPage { v: 1; by: string; note: string; prev?: string; has?: string[]; left?: true; of?: string }
interface ChangeValue extends SentPage { v: 1; by: string; note: string }
interface UsedValue { v: 1; used: true }
type Value = HeadValue | VersionValue | ChangeValue | Piece | UsedValue;

const HEAD = "head", USED = "used", MADE = /^v~(\d{1,5})~([^~]{1,80})$/, PIECE = /^p~[0-9a-f]{16}~\d{1,2}~[^~]{1,80}$/;
const account = (v: unknown): v is string => typeof v === "string" && /^[^~\p{Cc}]{1,80}$/u.test(v);
function readHead(raw: unknown): HeadValue | undefined {
  return isRecord(raw) && raw.v === 1 && typeof raw.n === "number" && readNumber(raw.n) === raw.n && account(raw.owner) ? { v: 1, n: raw.n, owner: raw.owner } : undefined;
}
function readChange(raw: unknown): ChangeValue | undefined {
  const page = isRecord(raw) && raw.v === 1 ? readSent(raw) : undefined;
  return page && isRecord(raw) ? { v: 1, ...page, by: line(raw.by, 60), note: line(raw.note, MAX_BUILD_NOTE) } : undefined;
}
function readVersion(raw: unknown): VersionValue | undefined {
  const change = readChange(raw);
  if (!change || !isRecord(raw)) return undefined;
  const has = Array.isArray(raw.has) ? raw.has.filter(isSha).slice(0, MAX_HAS) : [], of = line(raw.of, 60);
  return { ...change, ...(account(raw.prev) ? { prev: raw.prev } : {}), ...(has.length ? { has } : {}), ...(raw.left === true ? { left: true as const } : {}), ...(of ? { of } : {}) };
}
const isUsed = (raw: unknown): raw is UsedValue => isRecord(raw) && raw.v === 1 && raw.used === true;
const problem = (id: string, v: unknown): string | null =>
  (id === HEAD ? readHead(v) : id === USED ? isUsed(v) : MADE.test(id) ? readVersion(v) : id.startsWith("mine~") ? readChange(v) : PIECE.test(id) && isPiece(v)) ? null : "not something an app that is built together has";

type Collab = Pick<MiniCollab, "scope" | "room">;
type Room = CollabRoom<Value, never>;
const openRoom = async (collab: Collab, key: string, live: boolean): Promise<Room> => {
  const options: CollabRoomOptions<Value> = { scope: "team", ...(live ? {} : { presenceMs: 0 }), maxEntryBytes: ENTRY_MOST, validate: problem };
  const room = await collab.room<Value, never>(`team-build-${slugOf(key)}-${(await snapshotSha(key)).slice(0, 12)}`, options);
  await loaded(room);
  return room;
};
const codeOf = (e: unknown): string => { const { collabCode, code } = (e ?? {}) as { collabCode?: unknown; code?: unknown }; return String(collabCode ?? code ?? ""); };
const said = (e: unknown): Error => {
  const code = codeOf(e);
  if (code === "collab_forbidden") return new Error("You can look at what your team makes, but not add to it.");
  if (code === "collab_too_large") return new Error("This app has as many changes waiting as fit. Add one of them first.");
  return new Error("Your team didn't get this. Check your connection and try again.");
};

/** The app goes with everything that waited to be added. Each person keeps the app that they have. */
export async function dropBuild(collab: Collab, key: string): Promise<void> {
  const room = await openRoom(collab, key, false);
  try { await clearRoom(room); } finally { room.close(); }
}

/** `first` starts it with this page: only the person who shows the app does. */
export async function openTeamBuild(collab: Collab, key: string, first?: { page: TeamPage; note: string }): Promise<TeamBuild> {
  const self = collab.scope().self, me = self?.id ?? "", called = line(self?.name, 60) || "A teammate";
  const room = await openRoom(collab, key, true).catch((e) => { throw said(e); });
  const who = (e: CollabEntry<Value>, by: string): Who => (e.by === me ? { by: "You", ...(by ? { face: by } : {}), mine: true } : { by: by || "A teammate", mine: false });
  const idOf = (sum: string, i: number, owner: string) => `p~${sum.slice(0, 16)}~${i}~${owner}`;
  const headNow = () => { const e = room.get(HEAD), h = readHead(e?.value); return e && h && h.owner === e.by ? { ...h, seq: e.seq } : undefined; };
  const entryOf = (n: number, owner: string) => { const e = room.get(`v~${n}~${owner}`), v = e?.by === owner ? readVersion(e.value) : undefined; return e && v ? { e, v } : undefined; };
  const shas = (list: readonly BuildVersion[]) => new Set(list.flatMap((v) => [v.version, ...v.has]));

  const versions = (): BuildVersion[] => {
    const out: BuildVersion[] = [], head = headNow();
    let n = head?.n ?? 0, owner = head?.owner;
    while (owner && n > 0 && out.length < VERSIONS_LISTED) {
      const found = entryOf(n, owner);
      if (!found) break;
      const { e, v } = found;
      out.push({ n, owner, ...who(e, v.by), version: v.version, note: v.note, at: e.at, has: v.has ?? [], ...(v.left ? { left: true as const } : {}), ...(v.of ? { of: v.of } : {}) });
      n -= 1; owner = v.prev;
    }
    return out;
  };
  const change = (e: CollabEntry<Value>): BuildChange[] => {
    const c = e.id === `mine~${e.by}` ? readChange(e.value) : undefined;
    return c ? [{ owner: e.by, ...who(e, c.by), n: c.number, version: c.version, note: c.note, at: e.at }] : [];
  };
  const all = () => room.entries().filter((e) => e.id.startsWith("mine~")).flatMap(change);
  const writePage = async (number: number, page: TeamPage): Promise<SentPage> => {
    // Cleaned here as it is where it is read, so that everyone has the very same page under its version.
    const { pieces, ...rest } = await sent({ number, page: { header: page.header, html: sanitize(page.html).html } });
    const ops = pieces.map((t, i) => ({ op: "set" as const, id: idOf(rest.sum, i, me), value: { v: 1 as const, t } })).filter((o) => { const e = room.get(o.id); return !e || e.pending || !isPiece(e.value) || e.value.t !== o.value.t; });
    if (ops.length) await room.batch(ops);
    return { ...rest, pieces: pieces.length };
  };
  /** One's own pieces that no version and no change needs any more. Those that stay behind go the next time. */
  const tidy = async (): Promise<void> => {
    const used = new Set<string>(), use = (s: SentPage | undefined) => { if (s) used.add(s.sum.slice(0, 16)); };
    for (const v of versions().slice(0, PAGES_KEPT)) if (v.owner === me) use(entryOf(v.n, me)?.v);
    use(readChange(room.get(`mine~${me}`)?.value));
    const old = room.entries().filter((e) => e.by === me && PIECE.test(e.id) && !used.has(e.id.split("~")[1]));
    if (old.length) await room.batch(old.map((e) => ({ op: "del" as const, id: e.id }))).catch(() => {});
  };
  // One write of one's own after another: a change that is shared while the one before still goes out would take its pieces away.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => { const next = last.then(work, work); last = next.catch(() => {}); return next; };
  const live = () => { if (room.status !== "live") throw new Error("You are offline. Do this when you are back online."); };

  const build: TeamBuild = {
    key,
    canWrite: () => room.capabilities.canWrite && room.status !== "closed" && room.status !== "access-removed",
    offline: () => room.status === "offline",
    versions,
    changes: () => { const added = shas(versions()); return all().filter((c) => !c.mine && !added.has(c.version)).sort((a, b) => b.at - a.at); },
    own: () => all().find((c) => c.mine),
    here: () => {
      const out = new Map<string, Builder>();
      for (const p of room.freshPresence?.() ?? room.presence()) {
        if (p.id === me) continue;
        const doing = isRecord(p.live) ? line(p.live.doing, 120) : "";
        if (!out.has(p.id) || doing) out.set(p.id, { id: p.id, by: line(p.name, 60) || "A teammate", hue: p.hue, ...(doing ? { doing } : {}) });
      }
      return [...out.values()];
    },
    async page(of) {
      const value = "has" in of ? entryOf(of.n, of.owner)?.v : readChange(room.get(`mine~${of.owner}`)?.value);
      const page = value?.version === of.version ? await wholePage((i) => { const e = room.get(idOf(value.sum, i, of.owner)); return e && isPiece(e.value) ? { by: e.by, value: e.value } : undefined; }, value, of.owner) : undefined;
      if (page) return page;
      throw new Error(room.status === "offline" ? "You are offline, and this isn't on this device yet." : "This didn't arrive whole. Try again in a moment.");
    },
    share: (next) => inTurn(async () => {
      if (room.status !== "live") return;
      const id = `mine~${me}`, now = readChange(room.get(id)?.value);
      try {
        if (!next) { if (!room.get(id)) return; await room.remove(id); await tidy(); return; }
        const page = await writePage(next.n, next.page), note = line(next.note, MAX_BUILD_NOTE);
        if (now && now.sum === page.sum && now.number === page.number && now.note === note) return;
        await room.update(id, { v: 1, ...page, by: called, note });
        await tidy();
      } catch (e) { throw said(e); }
    }),
    add: ({ after, note, page, has = [], left, of }) => inTurn(async () => {
      live();
      const head = headNow();
      if ((head?.n ?? 0) !== after) return "late";
      const n = after + 1, id = `v~${n}~${me}`;
      try {
        const sentPage = await writePage(n, page);
        await room.update(id, { v: 1, ...sentPage, by: called, note: line(note, MAX_BUILD_NOTE), ...(head ? { prev: head.owner } : {}), ...(has.length ? { has: [...new Set(has)].slice(-MAX_HAS) } : {}), ...(left ? { left: true as const } : {}), ...(of ? { of } : {}) });
        try { await room.update(HEAD, { v: 1, n, owner: me }, { ifSeq: head?.seq ?? 0 }); } catch (e) {
          // The answer can be lost on the way: what the team has now says whether it went.
          const now = headNow();
          if (!(now?.n === n && now.owner === me)) {
            await room.remove(id).catch(() => {});
            await tidy();
            if (codeOf(e) === "collab_conflict") return "late";
            throw e;
          }
        }
        const got = versions()[0];
        if (!got || got.n < n) throw new Error("missing");
        // What this person had shown is in the app now.
        if (readChange(room.get(`mine~${me}`)?.value)?.version === sentPage.version) await room.remove(`mine~${me}`).catch(() => {});
        await tidy();
        return versions().find((v) => v.n === n && v.owner === me) ?? got;
      } catch (e) { throw said(e); }
    }),
    used: () => { const e = room.get(USED); return Boolean(e && e.by === ownerOf(key) && isUsed(e.value)); },
    setUsed: () => inTurn(async () => {
      if (ownerOf(key) !== me || room.status !== "live" || build.used()) return;
      try { await room.update(USED, { v: 1, used: true }); } catch (e) { throw said(e); }
    }),
    doing: (ask) => { room.setPresence({ live: ask ? { doing: line(ask, 120) } : null }); },
    onChange(f) { const off = (["change", "access", "status", "replaced", "presence"] as const).map((t) => room.subscribe(t, () => f())); return () => { for (const o of off) o(); }; },
    close: () => room.close(),
  };
  if (!first) return build;
  try {
    live();
    if (ownerOf(key) !== me) throw new Error("Only the person who shows this app can start this.");
    // What an earlier time left behind.
    await clearRoom(room);
    if ((await build.add({ after: 0, note: first.note, page: first.page })) === "late") throw new Error("Your team didn't get this. Try again in a moment.");
    return build;
  } catch (e) { room.close(); throw e; }
}

/** An app shown to the team that people build together, by the person who shows it. In the same room as the apps shown (teamApps.ts). */
export interface BuildValue { v: 1; app: string; build: true }
export const readBuilt = (raw: unknown): BuildValue | undefined => (isRecord(raw) && raw.v === 1 && raw.build === true && typeof raw.app === "string" && TEAM_KEY.test(raw.app) ? { v: 1, app: raw.app, build: true } : undefined);

export interface TeamBuilds {
  /** This app can be built together: since when. */
  built(key: string): { at: number } | undefined;
  /** Everyone who may add to the team's apps can build this one with its maker from now on, starting from this page. */
  startBuild(key: string, first: { page: TeamPage; note: string }): Promise<TeamBuild>;
  /** Nobody builds it together any more. Each person keeps the app that they have. */
  stopBuild(key: string): Promise<void>;
  openBuild(key: string): Promise<TeamBuild>;
}
interface Shown {
  get(id: string): CollabEntry<unknown> | undefined;
  update(id: string, value: BuildValue): Promise<unknown>;
  remove(id: string): Promise<void>;
}
export function teamBuilds({ collab, room, me, list, run }: { collab: Collab; room: Shown; me: string; list: () => TeamApp[]; run: (work: () => Promise<unknown>) => Promise<void> }): TeamBuilds {
  const idOf = (key: string) => `build~${key}~${ownerOf(key)}`;
  return {
    built(key) {
      const e = room.get(idOf(key));
      return e && e.by === ownerOf(key) && readBuilt(e.value)?.app === key && list().some((a) => a.key === key && !a.of) ? { at: e.at } : undefined;
    },
    async startBuild(key, first) {
      if (!list().some((a) => a.key === key && a.mine && !a.of)) throw new Error("Show the app to your team first.");
      const build = await openTeamBuild(collab, key, first);
      try { await run(() => room.update(idOf(key), { v: 1, app: key, build: true })); } catch (e) { build.close(); throw e; }
      return build;
    },
    async stopBuild(key) {
      if (ownerOf(key) !== me) return;
      await run(() => room.remove(idOf(key)));
      // Left behind, it is still out of everyone's sight, and goes when it is started again.
      await dropBuild(collab, key).catch(() => {});
    },
    openBuild: (key) => openTeamBuild(collab, key),
  };
}
