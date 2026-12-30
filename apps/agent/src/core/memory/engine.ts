// The memory engine (D16, MEM1-MEM5): typed items with provenance in scoped shards, quiet saving with its safeguards (D17),
// supersession, BM25 recall with an injection budget, fading to dormant, and forgetting what a deleted chat taught.
//
// Storage. One bounded array per scope, one kv key each, so a single value stays far below the 1 MiB limit:
//   person    mem2.person          in storage.person (follows the person; the host refuses org-context writes, D19)
//   workspace mem2.ws              in storage.kv of the workspace
//   project   mem2.p.<project>     in storage.kv
//   chat      mem2.c.<chat>        in storage.kv, dies with the chat
// Each shard also keeps a short change log (for Undo) that never holds the text of a forgotten item. The person's,
// the workspace's and each project's notes also have a commit history beside them (design 6.6: mem2.hist, and
// mem2.h.<project>), which loses every line about a note in the same write that drops the note. Everything is
// written through kv, so the sealing of kv values (data protection DP3) covers it without a change here.
import { deepCopy } from "../copy";
import type { KvStore } from "../types";
import { stableStringify } from "../stall";
import { jsonBytes, swapOrSet, updateKv } from "../store";
import { KEY } from "./keys";
import { memoryEnabled } from "./switch";
import { dayLabel, dropParts, rollDigests, shadowed } from "./digest";
import { vetDream, type Dropped } from "./dream";
import { PASTE_HOLD, splitPaste } from "./importText";
import { BM25_MIN, BM25_REL_MIN, MAX_DETAIL, MAX_TEXT, cleanAbout, cleanAliases, cleanText, guessType, mergeAliases, newItemId, normalize, retentionScore, scopeBoost, scopeLabel, searchText } from "./helpers";
import { DEFAULT_MEMORY_CONFIG, DAY, webHostsSeen, hostIsNever, type MemoryConfig } from "./config";
import { IMPORT_MAX_CHARS } from "./limits";
import { SENSITIVE_WORD, firstSensitiveSite } from "./sensitiveHosts";
import { foodNotes } from "./foods";
import { renderTree, treeEntries, type MemoryFile, type TreeNames } from "./files";
import { commitTree, diffHead, mergeLogs, isHistory, prune, readHistory, withChanges, type Commit, type History } from "./history";
import { pageValid, writePage, type ScopedPage } from "./onepager";
import { mergeShard } from "./merge";
import { screen, webRisk } from "./safety";
import { usableNote } from "./notebook";
import { findReplaced, relate } from "./slots";
import { FORGOTTEN_DAYS, FORGOTTEN_MAX, forgottenMark, inOwnWords, pageTask, unconfirmed } from "./upkeep";
import { HALLWAY_REFUSAL, inRoom, isHallway, roomTag, sameRoom } from "./rooms";
import { stopFor, stopOf, wordMatch, type CustomsStop } from "./customs";
import { PASTE_MIN_WORDS, PasteProbe, matchSources, type PasteMatches, type PasteSource } from "../customs-paste";
import { Bm25, contentSet, tokenEstimate, tokens } from "./text";
import { MEMORY_TYPES, type About, type DreamOp, type DreamPlan, type ImportSummary, type LogEntry, type MemoryContext, type MemoryItem, type MemoryType, type PageScope, type SaveRequest, type SaveResult, type ScopeKind, type Shard, type Source, type Who } from "./types";

const DISAGREES = "This disagrees with a note you wrote or confirmed, so it was not applied.";
const PAGE_SCOPES: readonly PageScope[] = ["person", "workspace", "project"];

export class MemoryError extends Error {
  code: string;
  constructor(message: string, code = "invalid_input") {
    super(message);
    this.code = code;
  }
}

export { KEY };

const MAX_LOG = 100;
const MAX_SHARD_BYTES = 800_000;
const SWEEP_EVERY = 6 * 3_600_000;
export { MAX_DETAIL, MAX_TEXT };

export interface Loc {
  scope: ScopeKind;
  id?: string;
}
const locKey = (l: Loc) => (l.scope === "person" ? KEY.person : l.scope === "workspace" ? KEY.ws : l.scope === "project" ? KEY.project(l.id ?? "") : KEY.chat(l.id ?? ""));
/** Where a scope's commit history is kept, in the same store as its notes. A chat's own notes have none: they die with the chat. */
const histKey = (l: Loc): string | undefined => (l.scope === "person" || l.scope === "workspace" ? KEY.hist : l.scope === "project" ? KEY.projectHist(l.id ?? "") : undefined);

/** A shard as read, with where it came from. */
interface Held {
  loc: Loc;
  shard: Shard;
}

/** Notes as they were before a change and after it, for an Undo that is held in memory only (`tracked`, `putBack`). */
export interface MemoryUndo {
  changes: { id: string; before?: MemoryItem; after?: MemoryItem }[];
}

/** What using a note leaves on it: not a change anyone made. */
const sameNote = (a: MemoryItem, b: MemoryItem) => {
  const plain = ({ uses: _u, lastUsedAt: _l, ...i }: MemoryItem) => JSON.stringify(i);
  return plain(a) === plain(b);
};

const recallLimit = (n: number | undefined) => Math.max(1, Math.min(50, Math.floor(n ?? 10)));

export interface EngineDeps {
  kv: KvStore;
  /** storage.person; absent when the host has none (an older Mini) or the app was not granted it. */
  person?: KvStore;
  /** The settings, or where to read them: a long-lived engine (the Memory sheet's) passes a function so a changed setting applies at once. */
  config?: MemoryConfig | (() => MemoryConfig);
  now?: () => number;
  newId?: () => string;
  /** The person's time zone in minutes east of UTC: where a day ends for the daily digests. UTC when absent. */
  tz?: number;
}

/** What one Dream pass did. */
export interface DreamResult {
  run: string;
  applied: DreamOp[];
  proposed: DreamOp[];
  dropped: Dropped[];
  /** The scopes whose one-pager the pass wrote. */
  pages: PageScope[];
}

export interface DreamRun {
  run: string;
  at: number;
  changes: number;
}

export interface RecallOptions {
  limit?: number;
  types?: MemoryType[];
  scopes?: ScopeKind[];
  /** Dormant items are found only when asked for. */
  includeDormant?: boolean;
  since?: number;
}

export interface Hit {
  item: MemoryItem;
  score: number;
}

export interface ChatForget {
  forgotten: MemoryItem[];
  revived: number;
  detached: number;
}

export class MemoryEngine {
  private config: () => MemoryConfig;
  private kv: KvStore;
  private person?: KvStore;
  private now: () => number;
  private newId: () => string;
  private chain: Promise<unknown> = Promise.resolve();
  /** The notes a shard held when it was read, so a write can tell that one has left it (see `scrub`). */
  private held = new WeakMap<Shard, ReadonlySet<string>>();
  /** A shard as storage had it when it was read for a change (JSON; undefined for nothing): what a write expects to find there still. */
  private read = new WeakMap<Shard, string | undefined>();
  /** Changes under way or waiting in `serial`: only a read for one of them is kept in `read`. */
  private changing = 0;
  /** Shards whose stored notes could not be read: shown as empty, never written over. */
  private unread = new WeakSet<Shard>();
  /** Notes of a shard that could not be read one by one: written back with it as they were. */
  private odd = new WeakMap<Shard, unknown[]>();
  private migration: Promise<void> | undefined;

  /** Minutes east of UTC where the person is: the days a note shows are theirs. */
  readonly tz: number;

  constructor(d: EngineDeps) {
    this.kv = d.kv;
    this.person = d.person;
    const config = d.config ?? DEFAULT_MEMORY_CONFIG;
    this.config = typeof config === "function" ? config : () => config;
    this.now = d.now ?? (() => Date.now());
    this.newId = d.newId ?? (() => newItemId(this.now()));
    this.tz = typeof d.tz === "number" && Number.isFinite(d.tz) ? Math.max(-840, Math.min(840, Math.round(d.tz))) : 0;
  }

  /** The settings as they are now. */
  get cfg(): MemoryConfig {
    return this.config();
  }

  private personOk: boolean | undefined;

  get hasPerson(): boolean {
    return !!this.person && this.cfg.personWide && this.personOk !== false;
  }

  /** Does this host give the app person-wide storage? Asked once; if not, memory stays per workspace. */
  private async probe(): Promise<void> {
    if (!this.person || !this.cfg.personWide || this.personOk !== undefined) return;
    try {
      await this.person.get(KEY.probe);
      this.personOk = true;
    } catch {
      this.personOk = false;
    }
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    this.changing++;
    const next = this.chain.then(fn, fn).finally(() => { this.changing--; });
    this.chain = next.catch(() => undefined);
    return next;
  }

  // ---------------------------------------------------------------- shards

  private storeOf(l: Loc): KvStore | undefined {
    return l.scope === "person" ? this.person : this.kv;
  }

  private async load(l: Loc, strict = false): Promise<Shard> {
    const store = this.storeOf(l);
    const empty: Shard = { v: 2, items: [], log: [] };
    if (!store) return empty;
    let raw: unknown;
    try {
      raw = await store.get(locKey(l));
    } catch (e) {
      if (strict) throw e;
      // person-wide storage that the host refuses reads like an empty store
      this.unread.add(empty);
      return empty;
    }
    const text = this.changing ? JSON.stringify(raw ?? undefined) : undefined;
    if (!raw || typeof raw !== "object") {
      if (this.changing) this.read.set(empty, text);
      if (raw === undefined || raw === null) this.held.set(empty, new Set());
      else this.unread.add(empty);
      return empty;
    }
    const s = raw as Partial<Omit<Shard, "v">> & { v?: unknown };
    const items = Array.isArray(s.items) ? s.items.filter((i): i is MemoryItem => !!i && typeof i.id === "string" && typeof i.text === "string") : [];
    const shard: Shard = {
      v: 2, items, log: Array.isArray(s.log) ? s.log : [], sweptAt: s.sweptAt, declined: Array.isArray(s.declined) ? s.declined : [],
      ...(Array.isArray(s.forgotten) && s.forgotten.length ? { forgotten: s.forgotten } : {}),
      ...(typeof s.dreamedAt === "number" ? { dreamedAt: s.dreamedAt } : {}),
      ...(s.rolled && typeof s.rolled.day === "number" && typeof s.rolled.week === "number" ? { rolled: { day: s.rolled.day, week: s.rolled.week } } : {}),
      ...(s.page && typeof s.page === "object" && typeof s.page.text === "string" ? { page: s.page } : {}),
    };
    if (this.changing) this.read.set(shard, text);
    this.held.set(shard, new Set(items.map((i) => i.id)));
    if ((s.items !== undefined && !Array.isArray(s.items)) || (typeof s.v === "number" && s.v > 2)) this.unread.add(shard);
    const odd = Array.isArray(s.items) ? (s.items as unknown[]).filter((i) => i && !items.includes(i as MemoryItem)) : [];
    if (odd.length) this.odd.set(shard, odd);
    return shard;
  }

  /** `hist` is this shard's history, already read and added to by the caller: it is written with the shard instead of read again. */
  private async store(l: Loc, shard: Shard, o: { aboutMe?: boolean; hist?: History } = {}): Promise<void> {
    const { hist, ...flags } = o;
    const store = this.storeOf(l);
    if (!store) throw new MemoryError("Person-wide memory is not available here.", "unavailable");
    if (this.unread.has(shard)) throw new MemoryError("What Mini remembers here could not be read. Nothing was changed, and what was kept is still there. An update of Mini, or a backup, may bring it back.", "unavailable");
    shard.log = shard.log.slice(-MAX_LOG);
    // A page goes with the first change to a note behind it, so storage never keeps a summary of something forgotten.
    if (shard.page && !pageValid(shard.page, shard.items)) delete shard.page;
    const odd = this.odd.get(shard), stored = odd ? { ...shard, items: [...shard.items, ...odd] } : shard;
    await this.write(l, store, shard, stored, l.scope === "person" ? flags : undefined);
    if (l.scope === "project" && l.id) await this.indexProject(l.id);
    await this.scrub(l, shard, flags, hist);
  }

  /**
   * Write a shard over what it was read from, and over nothing else: notes another writer stored meanwhile (another window, a
   * run, a bot) are merged in first (`mergeShard`), here and in `shard`. A store with no compare-and-swap (the person's own)
   * is read right before the write and once after it, so that a writer who came in between is seen.
   */
  private async write(l: Loc, store: KvStore, shard: Shard, stored: object, flags?: { aboutMe?: boolean }): Promise<void> {
    const key = locKey(l), known = this.read.has(shard);
    let next = stored, was = this.read.get(shard), atomic = !!store.compareExchange;
    for (let tries = 0; tries < 20; tries++) {
      if (jsonBytes(next) > MAX_SHARD_BYTES) throw new MemoryError("This memory is full; forget some notes first.", "limit");
      const now = atomic && tries === 0 ? was : JSON.stringify((await store.get(key)) ?? undefined);
      if (known && now !== was) {
        next = mergeShard(was === undefined ? undefined : JSON.parse(was), next, now === undefined ? undefined : JSON.parse(now));
        was = now;
        this.adopt(shard, next);
      }
      if (known && atomic) {
        try {
          if (!(await swapOrSet(store, key, was === undefined ? undefined : JSON.parse(was), next))) continue;
        } catch (e) {
          // A host that answers a swap without saying whether it was made: what is there is read, and written over as before.
          if ((e as { code?: string })?.code !== "atomic_outcome_unknown") throw e;
          atomic = false;
          continue;
        }
      } else {
        await store.set(key, next, flags);
        const stands = async () => stableStringify(JSON.parse(JSON.stringify((await store.get(key).catch(() => next)) ?? null))) === stableStringify(JSON.parse(JSON.stringify(next)));
        if (known && tries < 3 && !(await stands())) continue;
      }
      this.read.set(shard, JSON.stringify(next));
      return;
    }
    throw new MemoryError("What Mini remembers here kept changing. Try again.", "unavailable");
  }

  /** `shard` becomes what a merge made of it, so the rest of the change works on the notes that are really there. */
  private adopt(shard: Shard, merged: Partial<Shard>): void {
    const odd = new Set((this.odd.get(shard) ?? []).map((i) => JSON.stringify(i)));
    const { items = [], ...rest } = merged;
    for (const k of ["log", "sweptAt", "declined", "forgotten", "dreamedAt", "page", "rolled"] as const) if (!(k in rest)) delete (shard as Partial<Shard>)[k];
    Object.assign(shard, { log: [], ...rest, items: items.filter((i) => !odd.has(JSON.stringify(i))) });
    if (shard.page && !pageValid(shard.page, shard.items)) delete shard.page;
  }

  /** A scope's commit history, or nothing when it has none or cannot be read, now or at all (it is then left as it is). */
  private async loadHist(l: Loc): Promise<History | undefined> {
    const key = histKey(l);
    const store = this.storeOf(l);
    if (!key || !store) return undefined;
    try {
      const raw = await store.get(key);
      return raw === undefined || raw === null || isHistory(raw) ? readHistory(raw) : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * A history never outlives a note. Whatever left the shard in this write (forgotten, lapsed, taken back, moved
   * away) loses its lines in every commit, so the words of a forgotten note are not kept as "what it used to say".
   * A write that drops nothing reads no history.
   */
  private async scrub(l: Loc, shard: Shard, flags: { aboutMe?: boolean }, hist?: History): Promise<void> {
    const key = histKey(l);
    const store = this.storeOf(l);
    if (!key || !store) return;
    const now = new Set(shard.items.map((i) => i.id));
    const was = this.held.get(shard);
    this.held.set(shard, now);
    // A shard this engine did not read (or could not) may have lost anything.
    const lost = !was || [...was].some((id) => !now.has(id));
    if (!hist && !lost) return;
    const h = hist ?? readHistory(await store.get(key));
    const changed = prune(h, now);
    if (hist || changed) await store.set(key, h, l.scope === "person" ? flags : undefined);
  }

  /**
   * The tree a commit compares: where each of a shard's notes sits now, and what it says. Only the notes `ctx` can
   * see: a pass in one workspace does not write down what an organisation taught the person elsewhere.
   */
  private tree(shard: Shard, now: number, ctx: MemoryContext) {
    return treeEntries(shard.items.filter((i) => this.visible(i, ctx)), { now, tz: this.tz });
  }

  /** Records a stored shard as a commit, when its tree differs from the last one. History is a record, never a reason to fail. */
  private async record(l: Loc, shard: Shard, ctx: MemoryContext, meta: { id: string; at: number; by: string; message?: string; run?: string }): Promise<void> {
    const store = this.storeOf(l);
    const key = histKey(l);
    const hist = store && key ? await this.loadHist(l) : undefined;
    if (!store || !key || !hist) return;
    prune(hist, new Set(shard.items.map((i) => i.id)));
    if (!commitTree(hist, this.tree(shard, meta.at, ctx), meta)) return;
    await store.set(key, hist).catch(() => undefined);
  }

  private async indexProject(id: string): Promise<void> {
    await updateKv<{ projects?: string[] }>(this.kv, KEY.index, (idx) => {
      const list = Array.isArray(idx?.projects) ? idx.projects : [];
      return list.includes(id) ? undefined : { projects: [...list, id].slice(-100) };
    });
  }

  private async projects(strict = false): Promise<string[]> {
    const reading = this.kv.get<{ projects?: string[] }>(KEY.index);
    const idx = strict ? await reading : await reading.catch(() => undefined);
    return Array.isArray(idx?.projects) ? idx.projects : [];
  }

  /** The shards a chat in `ctx` can see, most general first. */
  private visibleLocs(ctx: MemoryContext): Loc[] {
    const out: Loc[] = [];
    if (this.hasPerson) out.push({ scope: "person" });
    out.push({ scope: "workspace" });
    if (ctx.project) out.push({ scope: "project", id: ctx.project });
    if (ctx.chatId) out.push({ scope: "chat", id: ctx.chatId });
    return out;
  }

  /** Origin check on read: what an organisation taught never shows in another organisation or a personal workspace. */
  private visible(i: MemoryItem, ctx: MemoryContext): boolean {
    if (i.origin?.org && i.origin.org !== ctx.org) return false;
    if (i.scope !== "person" && i.origin?.workspace && ctx.workspace && i.origin.workspace !== ctx.workspace) return false;
    return true;
  }

  /**
   * What a read in `ctx` may see: `visible`, and, for a run in a Room (Customs, labs), only the shared notes and that
   * Room's. Commit trees keep using `visible` alone, so a run in a Room never records another Room's notes as removed.
   */
  private seen(i: MemoryItem, ctx: MemoryContext): boolean {
    return this.visible(i, ctx) && inRoom(i, ctx.room);
  }

  /**
   * Notebook (labs): may the agent read this note? A line the person struck out never; with the lab on (`cfg.hold`), a
   * line waiting for them (`heldReason`) not until they keep it. Applied to every read that reaches the agent (the prompt's
   * blocks, recall, the files and their history, a tidy pass), never to the sheet, which shows the person everything.
   */
  private usable(i: MemoryItem): boolean {
    return usableNote(i, this.cfg.hold);
  }

  /** Fade, expire and drop what has run its course. Returns true when the shard changed. */
  private sweep(shard: Shard, now: number): boolean {
    const cfg = this.cfg;
    let changed = false;
    // Finished days and weeks are rolled up before their tasks can lapse below.
    if (cfg.digests) {
      for (const d of rollDigests(shard, cfg, now, this.newId, this.tz)) {
        shard.log.push({ id: this.newId(), at: now, op: "digest", itemId: d.id, by: "agent" });
        changed = true;
      }
    }
    const keep: MemoryItem[] = [];
    for (const i of shard.items) {
      if (i.type === "episode" && !i.pinned && i.expiresAt && i.expiresAt <= now) {
        shard.log.push({ id: this.newId(), at: now, op: "expire", itemId: i.id, by: "agent" });
        changed = true;
        continue;
      }
      if (i.status === "superseded" && now - (i.supersededAt ?? i.updatedAt) > cfg.supersededDays * DAY) {
        changed = true;
        continue;
      }
      if (cfg.factDays > 0 && (i.type === "fact" || i.type === "preference") && !i.pinned && i.author !== "person" && now - (i.lastUsedAt ?? i.updatedAt) > cfg.factDays * DAY) {
        shard.log.push({ id: this.newId(), at: now, op: "expire", itemId: i.id, by: "agent" });
        changed = true;
        continue;
      }
      if (cfg.fading && i.status === "active" && !i.pinned && i.type !== "episode" && retentionScore(i, now, cfg) < cfg.fadeBelow) {
        i.status = "dormant";
        i.dormantAt = now;
        shard.log.push({ id: this.newId(), at: now, op: "fade", itemId: i.id, by: "agent" });
        changed = true;
      }
      keep.push(i);
    }
    if (keep.length !== shard.items.length) shard.items = keep;
    if (shard.declined?.length) {
      const live = shard.declined.filter(([, until]) => until > now);
      // Older shards kept the words of what was declined; only a mark of them is needed.
      const words = live.some(([t]) => !t.startsWith("#"));
      if (words || live.length !== shard.declined.length) {
        shard.declined = live.map(([t, until]) => [t.startsWith("#") ? t : forgottenMark(t), until]);
        changed = true;
      }
    }
    if (shard.forgotten?.some(([, until]) => until <= now)) {
      shard.forgotten = shard.forgotten.filter(([, until]) => until > now);
      changed = true;
    }
    shard.sweptAt = now;
    return changed;
  }

  /** Load a shard for reading, running the fade/expiry sweep when it is due. */
  private async loadSwept(l: Loc): Promise<Shard> {
    const s = await this.load(l);
    const now = this.now();
    if (!s.sweptAt || now - s.sweptAt > SWEEP_EVERY || s.items.some((i) => i.type === "episode" && i.expiresAt && i.expiresAt <= now && !i.pinned)) {
      if (this.sweep(s, now) || !s.sweptAt) {
        try {
          await this.serial(async () => {
            const fresh = await this.load(l);
            this.sweep(fresh, now);
            await this.store(l, fresh);
            s.items = fresh.items;
            s.log = fresh.log;
          });
        } catch {
          // reading never fails because the sweep could not be saved
        }
      }
    }
    return s;
  }

  // ---------------------------------------------------------------- migration of the wave 6 memory

  /** Move `memory.md` and the task records into items, once per workspace. */
  migrate(): Promise<void> {
    return (this.migration ??= this.serial(async () => {
      // Two small reads that do not depend on each other: one wait, not two.
      const [, flag] = await Promise.all([this.probe(), this.kv.get(KEY.migrated).then((v) => ({ v }), () => undefined)]);
      if (!flag || flag.v) return;
      const md = await this.kv.get<string>("memory.md").catch(() => undefined);
      const tasks = await this.kv.get<LegacyTask[]>("memory.tasks").catch(() => undefined);
      const hasMd = typeof md === "string" && md.trim().length > 0;
      const hasTasks = Array.isArray(tasks) && tasks.length > 0;
      if (hasMd || hasTasks) {
        const now = this.now();
        const shard = await this.load({ scope: "workspace" });
        // The older memory stays where it is until it can be added to what is here.
        if (this.unread.has(shard)) return;
        const have = new Set(shard.items.map((i) => normalize(i.text)));
        const added: MemoryItem[] = [];
        if (hasMd) {
          for (const line of md.split("\n")) {
            const m = /^\s*[-*]\s+(.*\S)\s*$/.exec(line);
            if (!m) continue;
            const text = m[1].replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
            if (!text || have.has(normalize(text))) continue;
            have.add(normalize(text));
            added.push(this.make({ type: guessType(text), text, scope: "workspace", author: "import", source: { kind: "migration", at: now }, chats: [], status: "active", now }));
          }
        }
        if (hasTasks) {
          for (const t of tasks) {
            if (!t || typeof t.expiresAt !== "number" || t.expiresAt <= now || typeof t.prompt !== "string") continue;
            const run = t.runId ? await this.kv.get<{ conversationId?: string }>(`run:${t.runId}`).catch(() => undefined) : undefined;
            const chatId = typeof run?.conversationId === "string" ? run.conversationId : undefined;
            const it = this.make({
              type: "episode", text: t.prompt.slice(0, 200), detail: typeof t.outcome === "string" ? t.outcome.slice(0, MAX_DETAIL) : undefined, scope: "workspace", author: "import",
              source: { kind: "migration", at: typeof t.at === "number" ? t.at : now, runId: t.runId, chatId }, chats: chatId ? [chatId] : [], status: "active", now,
            });
            it.createdAt = it.updatedAt = it.validFrom = typeof t.at === "number" ? t.at : now;
            it.kept = t.kept === true;
            it.expiresAt = t.expiresAt;
            added.push(it);
          }
        }
        shard.items = [...added, ...shard.items].slice(0, this.cfg.maxItemsPerScope);
        await this.store({ scope: "workspace" }, shard);
      }
      await this.kv.set(KEY.migrated, { at: this.now() });
      await this.kv.delete?.("memory.md");
      await this.kv.delete?.("memory.tasks");
    }));
  }

  private make(o: { type: MemoryType; text: string; detail?: string; scope: ScopeKind; scopeId?: string; author: MemoryItem["author"]; source: Source; chats: string[]; status: MemoryItem["status"]; now: number; ctx?: MemoryContext; importance?: number; aliases?: string[]; about?: About; room?: Pick<MemoryItem, "room" | "roomName"> }): MemoryItem {
    return {
      id: this.newId(), type: o.type, text: o.text, ...(o.detail ? { detail: o.detail } : {}), scope: o.scope, ...(o.scopeId ? { scopeId: o.scopeId } : {}),
      ...(o.aliases?.length ? { aliases: o.aliases } : {}), ...(o.about ? { about: o.about } : {}),
      author: o.author, source: o.source, chats: o.chats,
      origin: { ...(o.ctx?.workspace ? { workspace: o.ctx.workspace } : {}), ...(o.ctx?.org ? { org: o.ctx.org } : {}), ...(o.ctx?.project ? { project: o.ctx.project } : {}) },
      createdAt: o.now, updatedAt: o.now, validFrom: o.now, uses: 0, importance: o.importance ?? 3, status: o.status, pinned: false,
      // Customs (labs): written in a Room, it stays in that Room. A tidy pass passes its sources' tag instead.
      ...(o.room ?? roomTag(o.ctx)),
    };
  }

  // ---------------------------------------------------------------- reading

  /**
   * One read of every shard the chat in `ctx` can see (swept, most general first). The shards are asked for together:
   * each is a round trip to the host, and a call that needs several views of the same notes (the run's prompt, the
   * sheet) builds them all from this one read instead of reading the shards again for each.
   */
  private async view(ctx: MemoryContext): Promise<Held[]> {
    await this.migrate();
    const locs = this.visibleLocs(ctx);
    const shards = await Promise.all(locs.map((l) => this.loadSwept(l)));
    return locs.map((loc, k) => ({ loc, shard: shards[k] }));
  }

  private itemsOf(view: readonly Held[], ctx: MemoryContext, all?: boolean): MemoryItem[] {
    const out: MemoryItem[] = [];
    for (const { shard } of view) for (const i of shard.items) if (this.seen(i, ctx) && (all || (i.status === "active" && this.usable(i)))) out.push(i);
    return out;
  }

  private pagesOf(view: readonly Held[]): ScopedPage[] {
    return view.flatMap(({ loc, shard }) => (loc.scope !== "chat" && shard.page ? [{ scope: loc.scope, page: shard.page }] : []));
  }

  /** The other projects of this workspace, which the sheet may show too. */
  private async otherProjects(ctx: MemoryContext): Promise<Held[]> {
    const locs: Loc[] = (await this.projects()).filter((p) => p !== ctx.project).map((id) => ({ scope: "project", id }));
    const shards = await Promise.all(locs.map((l) => this.load(l)));
    return locs.map((loc, k) => ({ loc, shard: shards[k] }));
  }

  /** The commits of `locs`, newest first, cut to the lines about notes `ctx` can see now. `have` are shards already read. */
  private async commitsOf(locs: readonly Loc[], ctx: MemoryContext, have: readonly Held[] = [], keep: (i: MemoryItem) => boolean = () => true): Promise<Commit[]> {
    const read = new Map(have.map((h) => [locKey(h.loc), h.shard]));
    const hists = await Promise.all(locs.filter((l) => histKey(l)).map(async (loc): Promise<History | undefined> => {
      const hist = await this.loadHist(loc);
      if (!hist?.commits.length) return undefined;
      const shard = read.get(locKey(loc)) ?? (await this.load(loc));
      const seen = new Set(shard.items.filter((i) => this.seen(i, ctx) && keep(i)).map((i) => i.id));
      return { head: {}, commits: hist.commits.map((c) => withChanges(c, c.changes.filter((x) => seen.has(x.itemId)))).filter((c) => c.changes.length) };
    }));
    return mergeLogs(hists.filter((h): h is History => !!h));
  }

  /** Every item the chat in `ctx` can see, oldest scope first. `all` includes proposals, dormant and superseded ones (the sheet). */
  async items(ctx: MemoryContext, o: { all?: boolean } = {}): Promise<MemoryItem[]> {
    return this.itemsOf(await this.view(ctx), ctx, o.all);
  }

  /** The one-pagers a Dream pass wrote for the scopes this chat can see. Whether one may still be shown is `pageValid`'s call. */
  async pages(ctx: MemoryContext): Promise<ScopedPage[]> {
    return this.pagesOf(await this.view(ctx));
  }

  /**
   * The "remember here" switch (workspace and project), read from the workspace's own store every time so the engine
   * obeys it for every caller: the loop, bots, channel runs, other apps and imports. A read that fails counts as off.
   * The person's own edits and forgetting never ask.
   */
  async off(ctx: MemoryContext): Promise<boolean> {
    return !(await memoryEnabled(this.kv, { project: ctx.project }));
  }

  /**
   * What a run's prompt is built from, in one read: the active notes, the ones `query` recalls (ranked, at most
   * `limit`), and the written one-pagers when `pages` asks for them.
   */
  async select(query: string, ctx: MemoryContext, o: { limit?: number; pages?: boolean } = {}): Promise<{ items: MemoryItem[]; hits: Hit[]; pages: ScopedPage[] }> {
    if (await this.off(ctx)) return { items: [], hits: [], pages: [] };
    const view = await this.view(ctx);
    const items = this.itemsOf(view, ctx);
    // What someone cannot eat comes first with a message about food, whatever words it shares with it.
    const first = foodNotes(query, items), ids = new Set(first.map((i) => i.id));
    const hits = [...first.map((item) => ({ item, score: 1 })), ...this.rank(query, items, {}, recallLimit(o.limit)).filter((h) => !ids.has(h.item.id))].slice(0, recallLimit(o.limit));
    return { items, hits, pages: o.pages === false ? [] : this.pagesOf(view) };
  }

  /**
   * The notes this chat can see as a tree of markdown files (design 6.6): rendered from the notes on every call,
   * nothing is kept on disk. `all` adds the workspace's other projects, as the sheet shows them.
   */
  async files(ctx: MemoryContext, o: { names?: TreeNames; all?: boolean } = {}): Promise<MemoryFile[]> {
    const view = await this.view(ctx);
    // What the agent reads as files: never a struck line, nor (Notebook lab) one still waiting for the person.
    const mine = this.itemsOf(view, ctx, true).filter((i) => this.usable(i));
    const pages = this.pagesOf(view).filter((p) => pageValid(p.page, mine));
    const items = o.all ? [...mine, ...(await this.allProjects(ctx)).filter((i) => this.usable(i))] : mine;
    return renderTree(items, { now: this.now(), tz: this.tz, names: o.names, pages });
  }

  /**
   * What changed and when, newest first: the commits of every scope this chat can see, a pass over several of them
   * as one. Only the lines about notes this chat can see now are returned.
   */
  async history(ctx: MemoryContext, o: { all?: boolean } = {}): Promise<Commit[]> {
    await this.migrate();
    const locs = this.visibleLocs(ctx);
    if (o.all) for (const p of await this.projects()) if (p !== ctx.project) locs.push({ scope: "project", id: p });
    return this.commitsOf(locs, ctx, [], (i) => this.usable(i));
  }

  /** Items of the other scopes in this workspace the sheet may show too: every project's. */
  async allProjects(ctx: MemoryContext): Promise<MemoryItem[]> {
    return (await this.otherProjects(ctx)).flatMap(({ shard }) => shard.items.filter((i) => this.seen(i, ctx)));
  }

  /**
   * Everything the Memory sheet shows, from one read of each shard: this chat's notes (`all` of them), the other
   * projects' notes, both as files, and the history of all of it. The same as `items`, `allProjects`, `files` and
   * `history` asked one after another, without reading every shard once for each.
   */
  async sheet(ctx: MemoryContext, o: { names?: TreeNames } = {}): Promise<{ items: MemoryItem[]; others: MemoryItem[]; files: MemoryFile[]; commits: Commit[] }> {
    const [view, rest] = await Promise.all([this.view(ctx), this.otherProjects(ctx)]);
    const items = this.itemsOf(view, ctx, true);
    const others = rest.flatMap(({ shard }) => shard.items.filter((i) => this.seen(i, ctx)));
    const pages = this.pagesOf(view).filter((p) => pageValid(p.page, items));
    const files = renderTree([...items, ...others], { now: this.now(), tz: this.tz, names: o.names, pages });
    const held = [...view, ...rest];
    return { items, others, files, commits: await this.commitsOf(held.map((h) => h.loc), ctx, held) };
  }

  /** Ranked recall: BM25 on the words, nudged by recency, importance and how specific the scope is. */
  async recall(query: string, ctx: MemoryContext, o: RecallOptions = {}): Promise<Hit[]> {
    if (await this.off(ctx)) return [];
    const pool = (await this.items(ctx, { all: o.includeDormant })).filter((i) => (i.status === "active" || (o.includeDormant && i.status === "dormant")) && this.usable(i));
    return this.rank(query, pool, o, recallLimit(o.limit));
  }

  /**
   * Customs (labs): the stop at the border for a read in a Room, or none. `query` is matched against every note the run
   * could reach if there were no wall (`visible`, Rooms ignored); the run is stopped when a note kept in another Room holds
   * clearly more of the question's words than anything its own Room has (`stopFor`). `id` is a read of one note by id. With no Room, never a stop.
   * Returns where the note is kept and its id, never its text.
   */
  async across(ctx: MemoryContext, ask: { query?: string; id?: string }): Promise<CustomsStop | undefined> {
    if (!ctx.room) return undefined;
    const view = await this.view(ctx);
    const pool: MemoryItem[] = [];
    for (const { shard } of view) for (const i of shard.items) if (i.status === "active" && this.visible(i, ctx) && this.usable(i)) pool.push(i);
    if (ask.id) {
      const item = pool.find((i) => i.id === ask.id);
      return item && !inRoom(item, ctx.room) ? stopOf(item) : undefined;
    }
    const question = contentSet(ask.query ?? "", "match");
    if (!question.size) return undefined;
    // On the words alone (`wordMatch`, `CUSTOMS_MARGIN`): recency, importance and pins rank recall, not which Room holds
    // the answer. A digest stays out while its tasks answer for themselves, as in recall.
    const hidden = shadowed(pool);
    const hits = pool.filter((i) => !hidden.has(i.id)).map((item) => ({ item, ...wordMatch(question, searchText(item)) }));
    return stopFor(hits.filter((h) => h.words > 0), ctx.room);
  }

  /**
   * Customs (labs), round nineteen: what the person reads in the customs note before a note crosses: the text and detail of
   * one note kept in another Room, for the person's own eyes in the Agent's UI. Only the person may; never a run, a tool or
   * an action (none calls this), and the model never sees what it returns. The same checks as `bringAcross`.
   */
  async peekAcross(id: string, ctx: MemoryContext, who: Who): Promise<{ status: "ok"; text: string; detail?: string } | { status: "refused"; reason: string }> {
    if (who.author !== "person") return { status: "refused", reason: "Only the person can bring a note into this room." };
    if (!ctx.room) return { status: "refused", reason: "This chat is not in a room." };
    // Customs (labs), the hallway: every Room reads the hallway, so a note brought into it would reach them all.
    if (isHallway(ctx.room)) return { status: "refused", reason: HALLWAY_REFUSAL };
    await this.migrate();
    for (const loc of this.visibleLocs(ctx)) {
      const src = (await this.load(loc)).items.find((i) => i.id === id && this.visible(i, ctx));
      if (!src) continue;
      if (!src.room || src.room === ctx.room || (src.status !== "active" && src.status !== "dormant")) return { status: "refused", reason: "That note is not kept in another room." };
      if (src.digest) return { status: "refused", reason: "A digest is rebuilt from its tasks, so it cannot be brought across." };
      return { status: "ok", text: src.text, ...(src.detail ? { detail: src.detail } : {}) };
    }
    return { status: "refused", reason: "That note is gone." };
  }

  /**
   * Customs (labs): the person brings one note from another Room into the run's Room (`ctx.room`), as a copy tagged with
   * this Room; the original stays where it was. Only the person may: any other author is refused, and no action calls
   * this (it is reached only from the Agent's UI, on a press of a customs stop). Recorded on the copy (`brought`), in the
   * change log (an add by the person, so Undo takes the copy back) and as a commit in the notes' history.
   *
   * `edit` (round nineteen, the customs note): the text and detail the person read and edited before pressing. When it
   * differs from the note, only what they wrote crosses (no aliases and no "about", which they did not see), and the copy
   * says it was edited. When it is the note unchanged, the copy is the whole note, as before.
   */
  async bringAcross(id: string, ctx: MemoryContext, who: Who, edit?: { text: string; detail?: string }): Promise<SaveResult> {
    if (who.author !== "person") return { status: "refused", code: "invalid", reason: "Only the person can bring a note into this room." };
    if (!ctx.room) return { status: "refused", code: "invalid", reason: "This chat is not in a room." };
    // Customs (labs), the hallway: every Room reads the hallway, so a note brought into it would reach them all.
    if (isHallway(ctx.room)) return { status: "refused", code: "invalid", reason: HALLWAY_REFUSAL };
    let edited: { text: string; detail?: string } | undefined;
    if (edit) {
      try {
        const detail = typeof edit.detail === "string" && edit.detail.trim() ? cleanText(edit.detail, MAX_DETAIL) : undefined;
        edited = { text: cleanText(edit.text, MAX_TEXT), ...(detail ? { detail } : {}) };
      } catch (e) {
        return { status: "refused", code: "invalid", reason: e instanceof Error && /at most/.test(e.message) ? e.message : "Write what should cross first." };
      }
    }
    await this.migrate();
    return this.serial(async () => {
      const now = this.now();
      for (const loc of this.visibleLocs(ctx)) {
        const shard = await this.load(loc);
        const src = shard.items.find((i) => i.id === id && this.visible(i, ctx));
        if (!src) continue;
        if (!src.room || src.room === ctx.room || (src.status !== "active" && src.status !== "dormant")) return { status: "refused", code: "invalid", reason: "That note is not kept in another room." };
        if (src.digest) return { status: "refused", code: "invalid", reason: "A digest is rebuilt from its tasks, so it cannot be brought across." };
        // The person's edit counts only where it changed something; unchanged, the whole note crosses as before.
        const own = edited && (normalize(edited.text) !== normalize(src.text) || (edited.detail ?? "") !== (src.detail ?? "")) ? edited : undefined;
        // Brought before, or this Room already says the same: nothing to copy.
        const nt = normalize(own ? own.text : src.text);
        const have = shard.items.find((i) => i.room === ctx.room && (i.status === "active" || i.status === "dormant") && (i.brought?.itemId === src.id || normalize(i.text) === nt));
        if (have) return { status: "duplicate", item: have };
        if (shard.items.reduce((n, i) => n + (i.digest ? 0 : 1), 0) >= this.cfg.maxItemsPerScope) return { status: "refused", code: "limit", reason: `Memory holds ${this.cfg.maxItemsPerScope} items in this scope; forget some first.` };
        // History (design 6.6): a checkpoint of what changed since the last commit, then the copy as its own commit.
        const hist = await this.loadHist(loc);
        if (hist) {
          const last = hist.commits.length ? hist.commits[hist.commits.length - 1].at : 0;
          const by = [...new Set(shard.log.filter((e) => e.at >= last).map((e) => e.by))].sort().join(", ") || "agent";
          commitTree(hist, this.tree(shard, now - 1, ctx), { id: this.newId(), at: now - 1, by });
        }
        const copy = this.make({
          type: src.type, text: own ? own.text : src.text, detail: own ? own.detail : src.detail, scope: loc.scope, scopeId: loc.id, author: "person",
          source: { kind: "sheet", at: now, ...(ctx.chatId ? { chatId: ctx.chatId } : {}) }, chats: ctx.chatId ? [ctx.chatId] : [],
          status: "active", now, ctx, importance: src.importance, ...(own ? {} : { aliases: src.aliases, about: src.about }), room: roomTag(ctx),
        });
        copy.brought = { from: src.room, ...(src.roomName ? { fromName: src.roomName } : {}), itemId: src.id, at: now, ...(own ? { edited: true } : {}) };
        if (src.type === "episode") {
          copy.kept = src.kept;
          copy.expiresAt = src.expiresAt ?? now + (src.kept ? this.cfg.keptDays : this.cfg.episodeDays) * DAY;
        }
        shard.items.unshift(copy);
        const entry: LogEntry = { id: this.newId(), at: now, op: "add", itemId: copy.id, by: "person" };
        shard.log.push(entry);
        if (hist) commitTree(hist, this.tree(shard, now, ctx), { id: entry.id, at: now, by: "person", message: `Brought from ${src.roomName ?? "another room"}${own ? ", edited" : ""}` });
        await this.store(loc, shard, hist ? { hist, aboutMe: true } : { aboutMe: true });
        return { status: "saved", item: copy, undo: entry.id };
      }
      return { status: "refused", code: "invalid", reason: "That note is gone." };
    });
  }

  /**
   * Customs (labs): the copy in `ctx.room` the person brought across from the note `fromId` (kept in another Room), or
   * none. Lets the chip and the Memory sheet offer "Send it back" after a reload. Reads only; never for a run or a tool.
   */
  async broughtCopy(fromId: string, ctx: MemoryContext): Promise<MemoryItem | undefined> {
    if (!ctx.room || isHallway(ctx.room)) return undefined;
    await this.migrate();
    for (const loc of this.visibleLocs(ctx)) {
      const hit = (await this.load(loc)).items.find((i) => i.brought?.itemId === fromId && i.room === ctx.room && (i.status === "active" || i.status === "dormant") && this.visible(i, ctx));
      if (hit) return hit;
    }
    return undefined;
  }

  /**
   * Customs (labs), round seventy-one: compare a paste in the message box with the notes the wall keeps, for the person's
   * own message box only (no run, tool or action calls this). Returns how many notes a run in `ctx.room` may read match it
   * and which other Rooms' notes do, by Room only, never a note's words. Nothing while the window has no Room.
   */
  async pasteMatches(paste: string, ctx: MemoryContext): Promise<PasteMatches> {
    const none: PasteMatches = { here: 0, hits: [] };
    if (!ctx.room) return none;
    const probe = new PasteProbe(paste);
    if (probe.words.length < PASTE_MIN_WORDS) return none;
    const sources: PasteSource[] = [];
    for (const { shard } of await this.view(ctx)) {
      for (const i of shard.items) {
        if ((i.status !== "active" && i.status !== "dormant") || !this.visible(i, ctx)) continue;
        sources.push({ text: i.detail ? `${i.text}\n${i.detail}` : i.text, ...(i.room ? { room: i.room } : {}), ...(i.roomName ? { roomName: i.roomName } : {}), here: inRoom(i, ctx.room) });
      }
    }
    return matchSources(probe, sources, "note");
  }

  /**
   * Customs (labs): the person sends a note they brought across back to its own Room. The copy leaves this Room
   * (`ctx.room`), so no run here reads it again; the original stays where it always was, in the Room it came from. Only
   * the person may, only for a copy they brought (`brought`) and only from the Room it was brought into. It only narrows
   * what a run here reads. Recorded in the change log as `back` with the copy as it was, so Undo (`undo`) puts exactly
   * that copy back. No action, tool or run calls this.
   */
  async sendBack(id: string, ctx: MemoryContext, who: Who): Promise<SaveResult> {
    if (who.author !== "person") return { status: "refused", code: "invalid", reason: "Only the person can send a note back." };
    if (!ctx.room || isHallway(ctx.room)) return { status: "refused", code: "invalid", reason: "This chat is not in a room." };
    await this.migrate();
    return this.serial(async () => {
      for (const loc of this.visibleLocs(ctx)) {
        const shard = await this.load(loc);
        const item = shard.items.find((i) => i.id === id && this.visible(i, ctx));
        if (!item) continue;
        if (!item.brought || item.room !== ctx.room || (item.status !== "active" && item.status !== "dormant")) return { status: "refused", code: "invalid", reason: "That note was not brought into this room." };
        const now = this.now();
        const entry: LogEntry = { id: this.newId(), at: now, op: "back", itemId: item.id, by: "person", before: deepCopy(item) };
        shard.items = shard.items.filter((i) => i.id !== item.id);
        for (const i of shard.items) if (i.conflictWith?.includes(item.id)) i.conflictWith = i.conflictWith.filter((x) => x !== item.id);
        shard.log.push(entry);
        // No commit: a history never outlives a note, so the copy's lines leave it with the copy (`scrub`).
        await this.store(loc, shard, { aboutMe: true });
        return { status: "saved", item, undo: entry.id };
      }
      return { status: "refused", code: "invalid", reason: "That note is gone." };
    });
  }

  rank(query: string, pool: MemoryItem[], o: RecallOptions, limit: number): Hit[] {
    const now = this.now();
    // A digest stays out while the tasks in it still answer for themselves.
    const hidden = shadowed(pool);
    let cand = hidden.size ? pool.filter((i) => !hidden.has(i.id)) : pool;
    if (o.types?.length) cand = cand.filter((i) => o.types!.includes(i.type));
    if (o.scopes?.length) cand = cand.filter((i) => o.scopes!.includes(i.scope));
    if (o.since) cand = cand.filter((i) => i.updatedAt >= o.since!);
    const q = tokens(query);
    const hasQuery = contentSet(query).size > 0;
    const docs = cand.map((i) => ({ id: i.id, tokens: tokens(searchText(i)) }));
    const bm = new Bm25(docs).score(q);
    const max = Math.max(0, ...bm.values());
    const out: Hit[] = [];
    for (const i of cand) {
      const raw = bm.get(i.id) ?? 0;
      if (hasQuery && !i.pinned && (raw < BM25_MIN || raw < BM25_REL_MIN * max)) continue;
      const age = Math.max(0, now - (i.lastUsedAt ?? i.updatedAt)) / DAY;
      const recency = Math.pow(0.5, age / 30);
      const score = 0.6 * (max ? raw / max : 0) + 0.2 * recency + 0.1 * ((i.importance - 1) / 4) + 0.1 * scopeBoost(i.scope) + (i.pinned ? 0.05 : 0);
      out.push({ item: i, score });
    }
    out.sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt);
    return out.slice(0, limit);
  }

  /** Items found by a conflict or text search, for the editor and for forgetting. */
  private async locate(ref: string, ctx: MemoryContext, statuses: MemoryItem["status"][] = ["active", "dormant", "proposed"]): Promise<{ loc: Loc; shard: Shard; item: MemoryItem }[]> {
    const out: { loc: Loc; shard: Shard; item: MemoryItem }[] = [];
    const locs: Loc[] = [...this.visibleLocs(ctx), ...(await this.projects()).filter((p) => p !== ctx.project).map((p): Loc => ({ scope: "project", id: p }))];
    for (const loc of locs) {
      const shard = await this.load(loc);
      for (const item of shard.items) if (statuses.includes(item.status) && this.seen(item, ctx)) out.push({ loc, shard, item });
    }
    const q = normalize(ref.replace(/^\s*[-*]\s+/, ""));
    const byId = out.filter((x) => x.item.id === ref.trim());
    if (byId.length) return byId;
    const exact = out.filter((x) => normalize(x.item.text) === q);
    if (exact.length) return exact;
    const alias = out.filter((x) => x.item.aliases?.includes(q));
    if (alias.length) return alias;
    return out.filter((x) => normalize(x.item.text).includes(q) || (x.item.detail && normalize(x.item.detail).includes(q)));
  }

  // ---------------------------------------------------------------- writing

  /** Where a new item goes, and whether the person must confirm it. */
  private placement(req: SaveRequest, ctx: MemoryContext, who: Who, type: MemoryType, own: boolean): { loc: Loc; why?: string; note?: string } {
    const home: Loc = ctx.project ? { scope: "project", id: ctx.project } : { scope: "workspace" };
    let want: ScopeKind | undefined = req.scope;
    const tainted = !own && !!(who.web?.length || who.tools?.length || who.earlier?.web?.length || who.earlier?.tools?.length);
    if (!want) {
      want = type === "preference" && !ctx.org && !tainted && who.author !== "import" && this.hasPerson ? "person" : home.scope;
    }
    if (type === "episode" && want !== "chat") want = home.scope;
    if (want === "person") {
      if (!this.hasPerson) return { loc: home, note: "Person-wide memory is off here, so it was saved to this workspace." };
      if (ctx.org) {
        // An organization's workspace may not teach the person-wide store (D19). Only an explicit "about me" gets through: the
        // person's own word goes in, anything the agent infers waits for a yes.
        if (!req.aboutMe) return { loc: home, note: "What an organisation's workspace teaches stays in that workspace." };
        if (who.author !== "person") return { loc: { scope: "person" }, why: "Learned in an organisation's workspace. Confirm that it is about you before it goes into your person-wide memory." };
      }
      return { loc: { scope: "person" } };
    }
    if (want === "project") return ctx.project ? { loc: { scope: "project", id: ctx.project } } : { loc: { scope: "workspace" }, note: "There is no project here, so it was saved to this workspace." };
    if (want === "chat") return ctx.chatId ? { loc: { scope: "chat", id: ctx.chatId } } : { loc: { scope: "workspace" } };
    return { loc: { scope: "workspace" } };
  }

  /**
   * Import notes the person pasted from another assistant. No model and no network: the text is split by rules, then each
   * note goes through `save` as the import author, so it is screened like anything an agent writes and always waits in
   * To check for a yes. Everything lands in the workspace (the person can Move it afterwards). Counts only come back;
   * the text of a note that was left out is never carried.
   */
  async importNotes(raw: string, ctx: MemoryContext): Promise<ImportSummary> {
    const out: ImportSummary = { added: 0, already: 0, leftOut: { credential: 0, sensitive: 0, injection: 0, declined: 0, tooLong: 0, other: 0 }, moreNotRead: 0, notDone: 0 };
    if (await this.off(ctx)) return { ...out, stopped: "off" };
    if (raw.length > IMPORT_MAX_CHARS) return { ...out, stopped: "too_long" };
    const parts = splitPaste(raw);
    out.already = parts.duplicatesInPaste;
    out.moreNotRead = parts.moreNotRead;
    out.leftOut.tooLong = parts.tooLong;
    if (!parts.notes.length && !parts.tooLong && !parts.moreNotRead) return { ...out, stopped: "empty" };
    await this.migrate();
    // `save` only de-duplicates against active and dormant notes; a second paste of the same list must not stack a second copy of every proposal.
    const have = new Set((await this.load({ scope: "workspace" })).items.filter((i) => i.status !== "superseded").map((i) => normalize(i.text)));
    const todo: string[] = [];
    for (const t of parts.notes) {
      if (have.has(normalize(t))) out.already++;
      else todo.push(t);
    }
    const who: Who = { author: "import", ...(ctx.chatId ? { chatId: ctx.chatId } : {}), hold: PASTE_HOLD, via: "paste" };
    for (let i = 0; i < todo.length; i++) {
      const r = await this.save({ text: todo[i], scope: "workspace" }, ctx, who);
      if (r.status === "proposed" || r.status === "saved") out.added++;
      else if (r.status === "duplicate") out.already++;
      else if (r.code === "credential" || r.code === "sensitive" || r.code === "injection" || r.code === "declined") out.leftOut[r.code]++;
      else if (r.code === "limit" || r.code === "off") {
        out.stopped = r.code;
        out.notDone = todo.length - i;
        break;
      } else out.leftOut.other++;
    }
    return out;
  }

  /** Save one item through every safeguard. Never throws for a refusal; read `status`. */
  async save(req: SaveRequest, ctx: MemoryContext, who: Who): Promise<SaveResult> {
    if (who.author !== "person" && (await this.off(ctx))) return { status: "refused", code: "off", reason: "Memory is off here, so nothing was saved." };
    await this.migrate();
    return this.serial(async () => {
      const cfg = this.cfg;
      const now = this.now();
      let text: string;
      let detail: string | undefined;
      try {
        text = cleanText(req.text, MAX_TEXT);
        detail = req.detail ? cleanText(req.detail, MAX_DETAIL) : undefined;
      } catch (e) {
        return { status: "refused", code: "invalid", reason: (e as Error).message };
      }
      const typed = who.author === "person";
      const v = screen(detail ? `${text}\n${detail}` : text, { typedByPerson: typed });
      if (!v.ok) return { status: "refused", code: v.code, reason: v.reason };
      const aliases = cleanAliases(req.aliases, text, { typedByPerson: typed });
      const about = cleanAbout(req.about, { typedByPerson: typed });
      const type: MemoryType = req.type && MEMORY_TYPES.includes(req.type) ? req.type : guessType(text);
      // Did the person say this themself in the chat? Then what else the run read does not matter; if not, it does (D162).
      const agent = who.author === "agent" || who.author === "dream";
      const own = agent && (who.confirmed === true || inOwnWords(text, who.said));
      const place = this.placement(req, ctx, who, type, own);
      const loc = place.loc;
      const shard = await this.load(loc);

      // A text the person declined is not proposed again for a while.
      const nt = normalize(text);
      const mark = forgottenMark(text);
      const marked = (l: [string, number][] | undefined) => !!l?.some(([t, until]) => (t === mark || t === nt) && until > now);
      // What the person has just said again counts for more than what they declined or forgot before.
      if (typed) {
        if (marked(shard.forgotten)) shard.forgotten = shard.forgotten!.filter(([t]) => t !== mark);
      } else if (!inOwnWords(text, who.said?.slice(-1))) {
        if (marked(shard.declined)) return { status: "refused", code: "declined", reason: "You declined that earlier, so it was not suggested again." };
        if (type !== "episode" && (marked(shard.forgotten) || (await this.forgottenElsewhere(loc, ctx, marked)))) return { status: "refused", code: "declined", reason: "You asked Mini to forget that, so it was not saved again. Say it again, or add it in Memory, to bring it back." };
      }

      // A site the person listed as never to be remembered (their own words come first): nothing from a run that read it is saved, quietly or as a proposal.
      const never = !typed ? who.web?.find((h) => hostIsNever(h, cfg.neverRememberHosts)) : undefined;
      if (never) return { status: "refused", code: "declined", reason: `You asked Mini never to remember anything from ${never}, so nothing was saved.` };

      // A private run (an Incognito task) leaves nothing behind, and neither does a run that read a bank, a health portal, a tax
      // or insurance account or a government sign-in. Only what the person types themself is saved.
      if (!typed && who.private) return { status: "refused", code: "declined", reason: "That task ran in Incognito, so nothing from it was saved." };
      const sensitive = !typed ? firstSensitiveSite(who.web) : undefined;
      if (sensitive) return { status: "refused", code: "declined", reason: `That task read a ${SENSITIVE_WORD[sensitive.kind]} site (${sensitive.host}), so nothing from it was saved.` };

      // Earlier turns of the same chat count too: what they read is still in front of the model. Not for the person's own words.
      if (agent && !own && type !== "episode") {
        const neverEarlier = who.earlier?.web?.find((h) => hostIsNever(h, cfg.neverRememberHosts));
        if (neverEarlier) return { status: "refused", code: "declined", reason: `You asked Mini never to remember anything from ${neverEarlier}, so nothing was saved.` };
        if (who.earlier?.private) return { status: "refused", code: "declined", reason: "Part of this chat ran in Incognito, so only what you say yourself is saved from it." };
        const private_ = firstSensitiveSite(who.earlier?.web);
        if (private_) return { status: "refused", code: "declined", reason: `This chat read a ${SENSITIVE_WORD[private_.kind]} site (${private_.host}), so only what you say yourself is saved from it.` };
      }

      // Status: who may save quietly (D17).
      let status: MemoryItem["status"] = "active";
      let why = place.why;
      const read = {
        web: [...new Set([...(who.web ?? []), ...(agent && !own ? who.earlier?.web ?? [] : [])])],
        tools: [...new Set([...(who.tools ?? []), ...(agent && !own ? who.earlier?.tools ?? [] : [])])],
        flagged: !!who.flagged || (agent && !own && type !== "episode" && !!who.earlier?.flagged),
      };
      const ask = (reason: string): void => {
        status = "proposed";
        why ??= reason;
      };
      if (who.author === "external") ask("Suggested by another tool through the CLI or MCP.");
      else if (who.author === "import") ask(who.hold ?? PASTE_HOLD);
      else if (who.author === "agent" || who.author === "dream") {
        if (who.hold) ask(who.hold);
        else if (who.flagged) ask("A page this task read tried to give the agent instructions, so nothing was saved on its own.");
        else if (!cfg.learnQuietly) ask("Learning quietly is off, so the agent asks first.");
        else if (place.why) status = "proposed";
        if (status === "active" && who.web?.length) {
          const risk = webRisk(text);
          if (risk) ask(`Learned after reading ${who.web.slice(0, 2).join(", ")}, and ${risk}, so it waits for your OK.`);
        }
        // Words from a page never become something the agent relies on by themselves (D162).
        if (status === "active" && !own && type !== "episode") {
          if (who.earlier?.flagged) ask("A page this chat read tried to give the agent instructions, so nothing was saved on its own.");
          else if (read.web.length) ask("You did not say this yourself, so it waits for your OK.");
        }
        if (who.runId) {
          const mine = this.countRun(shard, who.runId) + (await this.countOther(loc, ctx, who.runId));
          if (mine >= cfg.maxSavesPerRun) return { status: "refused", code: "limit", reason: `One task saves at most ${cfg.maxSavesPerRun} memories on its own. Ask the person before saving more.` };
        }
      }
      if (place.note && !why && status === "active") why = undefined;

      // Duplicates and contradictions among what is active in the same scope.
      // A run in a Room (Customs, labs) neither confirms, replaces nor flags another Room's notes: it cannot see them.
      const active = shard.items.filter((i) => (i.status === "active" || i.status === "dormant") && inRoom(i, ctx.room));
      const scopedActive = active.filter((i) => i.type !== "episode");
      const superseded: MemoryItem[] = [];
      const conflicts: MemoryItem[] = [];
      let replaceTargets: MemoryItem[] = [];
      // The person's notes: what they wrote, and, for words that are not theirs, what they said or confirmed too (D162).
      const theirs = (i: MemoryItem) => i.author === "person" || (!own && !!(i.source.said || i.checkedAt));
      if (type !== "episode") {
        if (req.replaces) {
          replaceTargets = findReplaced(req.replaces, scopedActive);
          if (replaceTargets.length > 1) return { status: "refused", code: "invalid", reason: `"${req.replaces}" matches more than one note. Say which one: ${replaceTargets.slice(0, 5).map((i) => `"${i.text}"`).join(", ")}.` };
        }
        const rel = scopedActive.map((i) => ({ i, r: relate(text, i.text) }));
        const same = rel.find((x) => x.r.relation === "same");
        if (same && !replaceTargets.length) {
          // Said again: it counts as confirmation, and a person typing it makes the note theirs.
          const it = same.i;
          if (who.chatId && !it.chats.includes(who.chatId)) it.chats.push(who.chatId);
          it.lastUsedAt = now;
          it.uses++;
          if (it.status === "dormant") { it.status = "active"; it.dormantAt = undefined; }
          if (typed) it.author = "person";
          // Said by the person now, whatever it was first learned from.
          else if (own && unconfirmed(it)) it.source.said = true;
          // Other words for the same thing are kept, so the note is found by them next time.
          const merged = mergeAliases(it.aliases, cleanAliases(aliases, it.text, { typedByPerson: typed }));
          if (merged) it.aliases = merged;
          if (about && !it.about) it.about = about;
          await this.store(loc, shard, { aboutMe: req.aboutMe });
          return { status: "duplicate", item: it };
        }
        if (!replaceTargets.length) {
          const related = rel.filter((x) => x.r.relation === "update" || x.r.relation === "conflict");
          const cue = related.some((x) => x.r.relation === "update");
          const best = related.sort((a, b) => b.r.strength - a.r.strength)[0];
          const unique = related.length === 1 || (best && related.filter((x) => x !== best && x.r.strength >= best.r.strength - 0.15).length === 0);
          if (cue && unique && best) replaceTargets = [best.i];
          else if (typed && related.length && related.every((x) => x.i.author !== "person")) replaceTargets = related.map((x) => x.i); // the person's word beats inferred notes
          else conflicts.push(...related.map((x) => x.i));
        }
        // An agent never replaces what the person wrote: it becomes a proposal that says so.
        if (!typed && replaceTargets.some(theirs)) {
          const mine = replaceTargets.filter(theirs);
          conflicts.push(...mine);
          replaceTargets = replaceTargets.filter((i) => !theirs(i));
          status = "proposed";
          why = DISAGREES;
        }
      }
      // What an agent infers never sits quietly next to something the person wrote that it contradicts: the person decides.
      if (!typed && status === "active" && conflicts.some(theirs)) {
        status = "proposed";
        why = DISAGREES;
      }
      // Digests are bounded by the calendar, so they do not take room from notes.
      const full = () => shard.items.reduce((n, i) => n + (i.digest ? 0 : 1), 0) >= cfg.maxItemsPerScope;
      if (full()) {
        shard.items = shard.items.filter((i) => i.status !== "superseded");
        if (full()) {
          const drop = [...shard.items].filter((i) => i.status === "dormant" && !i.pinned).sort((a, b) => (a.lastUsedAt ?? a.updatedAt) - (b.lastUsedAt ?? b.updatedAt))[0];
          if (drop) shard.items = shard.items.filter((i) => i !== drop);
          else return { status: "refused", code: "limit", reason: `Memory holds ${cfg.maxItemsPerScope} items in this scope; forget some first.` };
        }
      }

      const source: Source = {
        kind: who.author === "person" ? "sheet" : who.author === "external" ? "external" : who.author === "import" ? "migration" : "run",
        at: now, ...(who.runId ? { runId: who.runId } : {}), ...(who.chatId ? { chatId: who.chatId } : {}), ...(read.web.length ? { web: read.web.slice(0, 3) } : {}), ...(read.flagged ? { flagged: true } : {}),
        ...(read.tools.length ? { tools: read.tools.slice(0, 3) } : {}),
        ...(own && who.author === "agent" ? { said: true } : {}),
        ...(who.via ? { via: who.via } : {}),
      };
      const item = this.make({ type, text, detail, scope: loc.scope, scopeId: loc.id, author: who.author, source, chats: who.chatId ? [who.chatId] : [], status, now, ctx, importance: clampInt(req.importance, 1, 5, 3), aliases, about });
      if (why) item.why = why;
      if (who.confirmed) item.cleared = now;
      if (req.pinned) item.pinned = true;
      if (type === "episode") {
        item.kept = req.kept === true;
        item.expiresAt = now + (item.kept ? cfg.keptDays : cfg.episodeDays) * DAY;
        if (who.runId) {
          // A run that finishes again replaces its earlier record, in the digests too.
          const again = new Set(shard.items.filter((i) => i.type === "episode" && !i.digest && i.source.runId === who.runId).map((i) => i.id));
          if (again.size) {
            shard.items = shard.items.filter((i) => !again.has(i.id));
            dropParts(shard, { ids: again }, this.tz);
          }
        }
      }
      if (status === "active") {
        for (const old of replaceTargets) {
          shard.log.push({ id: this.newId(), at: now, op: "supersede", itemId: old.id, by: who.author, before: deepCopy(old) });
          old.status = "superseded";
          old.supersededBy = item.id;
          old.supersededAt = now;
          superseded.push(old);
        }
      } else if (replaceTargets.length) {
        // A proposal that would replace something says what, and replaces nothing until accepted.
        item.why = `${item.why ? item.why + " " : ""}Would replace: ${replaceTargets.map((i) => `“${i.text.slice(0, 80)}”`).join(", ")}.`;
        item.conflictWith = replaceTargets.map((i) => i.id);
      }
      if (conflicts.length && status === "active") {
        item.conflictWith = conflicts.map((c) => c.id);
        for (const c of conflicts) c.conflictWith = [...new Set([...(c.conflictWith ?? []), item.id])];
      } else if (conflicts.length) item.conflictWith = [...new Set([...(item.conflictWith ?? []), ...conflicts.map((c) => c.id)])];
      shard.items.unshift(item);
      const entry: LogEntry = { id: this.newId(), at: now, op: "add", itemId: item.id, by: who.author, ...(who.author === "dream" && who.runId ? { run: who.runId } : {}) };
      shard.log.push(entry);
      await this.store(loc, shard, { aboutMe: req.aboutMe === true });
      return { status: status === "proposed" ? "proposed" : "saved", item, superseded: superseded.length ? superseded : undefined, conflicts: conflicts.length ? conflicts : undefined, undo: entry.id, ...(place.note ? { reason: place.note } : {}) };
    });
  }

  /** Did the person forget this in another scope the chat can see? A note forgotten in one place does not come back in the next. */
  private async forgottenElsewhere(here: Loc, ctx: MemoryContext, marked: (l: Shard["forgotten"]) => boolean): Promise<boolean> {
    const others = this.visibleLocs(ctx).filter((l) => l.scope !== here.scope || l.id !== here.id);
    return (await Promise.all(others.map((l) => this.load(l)))).some((s) => marked(s.forgotten));
  }

  private countRun(shard: Shard, runId: string): number {
    return shard.items.filter((i) => i.source.runId === runId && i.type !== "episode" && (i.author === "agent" || i.author === "dream")).length;
  }

  /** Saves of this run in the other shards of the chat (a run may save to several scopes). */
  private async countOther(here: Loc, ctx: MemoryContext, runId: string): Promise<number> {
    const others = this.visibleLocs(ctx).filter((l) => l.scope !== here.scope || l.id !== here.id);
    const shards = await Promise.all(others.map((l) => this.load(l)));
    return shards.reduce((n, s) => n + this.countRun(s, runId), 0);
  }

  /** A finished task as an episode (30 days, 90 when kept). A run the guard flagged only proposes it. */
  async recordTask(r: { prompt: string; outcome: string; runId?: string; chatId?: string; kept?: boolean; flagged?: boolean; web?: string[]; earlierWeb?: string[]; private?: boolean }, ctx: MemoryContext): Promise<SaveResult> {
    const clip = (s: string, n: number) => s.replace(/\s+/g, " ").trim().slice(0, n);
    let prompt = clip(r.prompt, 200) || "(task)";
    let outcome = clip(r.outcome, 400);
    const v = screen(prompt, { typedByPerson: true });
    if (!v.ok) prompt = "(hidden: looked like a credential)";
    const o = screen(outcome);
    if (!o.ok && o.code !== "sensitive") outcome = o.code === "credential" ? "(hidden: looked like a credential)" : "(hidden: looked like an instruction)";
    const res = await this.save({ text: prompt, detail: outcome || undefined, type: "episode", kept: r.kept }, ctx, { author: "agent", runId: r.runId, chatId: r.chatId ?? ctx.chatId, flagged: r.flagged, web: r.web, ...(r.earlierWeb?.length ? { earlier: { web: r.earlierWeb } } : {}), private: r.private });
    return res;
  }

  // ---------------------------------------------------------------- changes the person makes

  private async mutate<T>(id: string, ctx: MemoryContext, fn: (shard: Shard, item: MemoryItem, loc: Loc) => T | Promise<T>): Promise<T | undefined> {
    await this.migrate();
    return this.serial(async () => {
      const locs: Loc[] = [...this.visibleLocs(ctx), ...(await this.projects()).filter((p) => p !== ctx.project).map((p): Loc => ({ scope: "project", id: p }))];
      for (const loc of locs) {
        const shard = await this.load(loc);
        const item = shard.items.find((i) => i.id === id);
        if (item && this.seen(item, ctx)) {
          const out = await fn(shard, item, loc);
          await this.store(loc, shard, { aboutMe: true });
          return out;
        }
      }
      return undefined;
    });
  }

  /** Edit the text of an item (same checks as a new one; a person editing is allowed sensitive words, never credentials). */
  async edit(id: string, text: string, ctx: MemoryContext): Promise<SaveResult> {
    if ((await this.locate(id, ctx)).some((x) => x.item.id === id && x.item.digest)) return { status: "refused", code: "invalid", reason: "A digest is rebuilt from its tasks. Forget a task to take it out." };
    let t: string;
    try {
      t = cleanText(text, MAX_TEXT);
    } catch (e) {
      return { status: "refused", code: "invalid", reason: (e as Error).message };
    }
    const v = screen(t, { typedByPerson: true });
    if (!v.ok) return { status: "refused", code: v.code, reason: v.reason };
    const out = await this.mutate(id, ctx, (shard, item) => {
      const now = this.now();
      const e: LogEntry = { id: this.newId(), at: now, op: "edit", itemId: id, by: "person", before: deepCopy(item) };
      shard.log.push(e);
      item.text = t;
      // An alias the new wording already says is no longer another word for it.
      const aliases = cleanAliases(item.aliases, t, { typedByPerson: true });
      if (aliases.length) item.aliases = aliases;
      else delete item.aliases;
      item.updatedAt = now;
      item.author = "person";
      if (item.status === "dormant") { item.status = "active"; item.dormantAt = undefined; }
      return { status: "saved" as const, item, undo: e.id };
    });
    return out ?? { status: "refused", code: "invalid", reason: "That note is gone." };
  }

  async pin(id: string, on: boolean, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (shard, item) => {
      item.pinned = on;
      if (on && item.status === "dormant") { item.status = "active"; item.dormantAt = undefined; }
      shard.log.push({ id: this.newId(), at: this.now(), op: "pin", itemId: id, by: "person" });
      return true;
    }));
  }

  /**
   * Notebook (labs): strike a line out, or take the strike back. A struck line stays for the person to read and is never
   * put in front of the agent. Logged as an edit with what it was, so the sheet's Undo takes it back.
   */
  async strike(id: string, on: boolean, ctx: MemoryContext): Promise<string | undefined> {
    return this.mutate(id, ctx, (shard, item) => {
      if (item.status === "proposed" || item.status === "superseded" || !!item.struck === on) return undefined;
      const now = this.now();
      const e: LogEntry = { id: this.newId(), at: now, op: "edit", itemId: id, by: "person", before: deepCopy(item) };
      shard.log.push(e);
      if (on) item.struck = now;
      else delete item.struck;
      return e.id;
    });
  }

  /**
   * Notebook (labs): the person keeps a line that was waiting for them, so the agent may use it from now on. Its words
   * and provenance stay as they were; only the hold is lifted. Logged as an edit, so Undo puts it back on hold.
   */
  async keepHeld(id: string, ctx: MemoryContext): Promise<string | undefined> {
    return this.mutate(id, ctx, (shard, item) => {
      if (item.status !== "active" && item.status !== "dormant") return undefined;
      if (item.cleared) return undefined;
      const now = this.now();
      const e: LogEntry = { id: this.newId(), at: now, op: "edit", itemId: id, by: "person", before: deepCopy(item) };
      shard.log.push(e);
      item.cleared = now;
      return e.id;
    });
  }

  /** Keep a finished task 90 days (or let it lapse at 30 again). */
  async keep(id: string, kept: boolean, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (_s, item) => {
      if (item.type !== "episode" || item.digest) return false;
      item.kept = kept;
      item.expiresAt = item.createdAt + (kept ? this.cfg.keptDays : this.cfg.episodeDays) * DAY;
      return true;
    }));
  }

  /** Accept a proposal: it becomes active (and replaces what it said it would). */
  async accept(id: string, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (shard, item) => {
      if (item.status !== "proposed") return false;
      const now = this.now();
      item.status = "active";
      item.cleared = now;
      item.why = undefined;
      item.updatedAt = now;
      for (const oid of item.conflictWith ?? []) {
        const old = shard.items.find((i) => i.id === oid);
        if (old && item.why !== "") {
          shard.log.push({ id: this.newId(), at: now, op: "supersede", itemId: old.id, by: "person", before: deepCopy(old) });
          old.status = "superseded";
          old.supersededBy = item.id;
          old.supersededAt = now;
        }
      }
      item.conflictWith = undefined;
      shard.log.push({ id: this.newId(), at: now, op: "accept", itemId: id, by: "person" });
      return true;
    }));
  }

  /** Decline a proposal: it is deleted and not suggested again for a while. */
  async decline(id: string, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (shard, item) => {
      if (item.status !== "proposed") return false;
      shard.items = shard.items.filter((i) => i.id !== id);
      shard.log = shard.log.filter((e) => e.itemId !== id);
      shard.declined = [...(shard.declined ?? []), [forgottenMark(item.text), this.now() + this.cfg.declinedDays * DAY] as [string, number]].slice(-50);
      return true;
    }));
  }

  /** Move an item to another scope the chat can reach (the sheet's "Move to"). Org-origin items cannot go person-wide. */
  async move(id: string, to: ScopeKind, ctx: MemoryContext): Promise<SaveResult> {
    const found = await this.locate(id, ctx);
    const hit = found.find((x) => x.item.id === id);
    if (!hit) return { status: "refused", code: "invalid", reason: "That note is gone." };
    const it = hit.item;
    if (it.digest) return { status: "refused", code: "invalid", reason: "A digest stays with the tasks it sums up." };
    if (to === "person" && (ctx.org || it.origin.org)) return { status: "refused", code: "invalid", reason: "What an organisation's workspace taught stays in that workspace." };
    if (to === "person" && !this.hasPerson) return { status: "refused", code: "unavailable", reason: "Person-wide memory is off or not available here." };
    if (to === "project" && !ctx.project) return { status: "refused", code: "invalid", reason: "There is no project here." };
    if (to === "chat" && !ctx.chatId) return { status: "refused", code: "invalid", reason: "There is no chat here." };
    const dest: Loc = to === "person" ? { scope: "person" } : to === "project" ? { scope: "project", id: ctx.project } : to === "chat" ? { scope: "chat", id: ctx.chatId } : { scope: "workspace" };
    if (dest.scope === hit.loc.scope && dest.id === hit.loc.id) return { status: "saved", item: it };
    return this.serial(async () => {
      const from = await this.load(hit.loc);
      const idx = from.items.findIndex((i) => i.id === id);
      if (idx < 0) return { status: "refused" as const, code: "invalid" as const, reason: "That note is gone." };
      const [moved] = from.items.splice(idx, 1);
      if (moved.type === "episode") dropParts(from, { ids: new Set([id]) }, this.tz);
      moved.scope = dest.scope;
      moved.scopeId = dest.id;
      moved.updatedAt = this.now();
      const into = await this.load(dest);
      into.items.unshift(moved);
      await this.store(dest, into, { aboutMe: true });
      await this.store(hit.loc, from);
      return { status: "saved" as const, item: moved };
    });
  }

  /**
   * Forget by id, exact text, or the one note that contains the text. Several matches remove nothing and return the
   * candidates. Forgetting is final: no copy of the text stays in the change log.
   */
  async forget(ref: string, ctx: MemoryContext): Promise<{ removed: MemoryItem[]; candidates?: string[] }> {
    if (typeof ref !== "string" || !ref.trim()) throw new MemoryError("text is required");
    await this.migrate();
    const found = await this.locate(ref, ctx);
    if (found.length > 1) return { removed: [], candidates: found.slice(0, 10).map((x) => x.item.text) };
    if (!found.length) return { removed: [] };
    return { removed: [await this.remove(found[0].item.id, ctx)].filter((x): x is MemoryItem => !!x) };
  }

  /** Delete one item for good. */
  async remove(id: string, ctx: MemoryContext): Promise<MemoryItem | undefined> {
    return this.mutate(id, ctx, (shard, item) => {
      // A note the Dream pass merged holds the words of the notes it replaced: forgetting it forgets them too.
      const gone = new Set([id, ...(item.author === "dream" ? shard.items.filter((i) => i.status === "superseded" && i.supersededBy === id).map((i) => i.id) : [])]);
      // So does a tidy's suggestion that was drawn from it.
      for (const i of shard.items) if (i.status === "proposed" && i.author === "dream" && i.conflictWith?.includes(id)) gone.add(i.id);
      const lost = shard.items.filter((i) => gone.has(i.id));
      // The words go; a one-way mark stays, so the agent does not save the same thing again on its own.
      const until = this.now() + FORGOTTEN_DAYS * DAY;
      const marks = new Map((shard.forgotten ?? []).map((m) => [m[0], m]));
      for (const i of lost) if (i.type !== "episode") marks.set(forgottenMark(i.text), [forgottenMark(i.text), until]);
      if (marks.size) shard.forgotten = [...marks.values()].slice(-FORGOTTEN_MAX);
      shard.items = shard.items.filter((i) => !gone.has(i.id));
      shard.log = shard.log.filter((e) => !gone.has(e.itemId));
      dropParts(shard, { ids: gone }, this.tz);
      for (const i of shard.items) {
        // A suggestion that quoted it stops quoting it.
        if (i.why && (lost.some((l) => i.why!.includes(l.text.slice(0, 80))) || (i.status === "proposed" && i.conflictWith?.some((x) => gone.has(x))))) i.why = "This was about a note you have since forgotten.";
        if (i.conflictWith?.some((x) => gone.has(x))) i.conflictWith = i.conflictWith.filter((x) => !gone.has(x));
      }
      shard.log.push({ id: this.newId(), at: this.now(), op: "forget", itemId: id, by: "person" });
      return item;
    });
  }

  // ---------------------------------------------------------------- upkeep: the person settles what is unsure (D162)

  /** The person says these notes are right as they are: they count as confirmed, and a faded one is used again. */
  async confirm(ids: readonly string[], ctx: MemoryContext): Promise<number> {
    let n = 0;
    for (const id of ids) {
      if (await this.mutate(id, ctx, (shard, item) => {
        if (item.status !== "active" && item.status !== "dormant") return false;
        const now = this.now();
        shard.log.push({ id: this.newId(), at: now, op: "edit", itemId: id, by: "person", before: deepCopy(item) });
        this.vouch(item, now);
        return true;
      })) n++;
    }
    return n;
  }

  private vouch(item: MemoryItem, now: number): void {
    item.checkedAt = item.cleared = item.lastUsedAt = now;
    if (item.status === "dormant") { item.status = "active"; item.dormantAt = undefined; }
  }

  /** The notes that disagree with this one, and with each other, in its scope. */
  private rivals(shard: Shard, item: MemoryItem, ctx: MemoryContext): MemoryItem[] {
    const group = new Set([item]);
    for (const x of group) for (const o of shard.items) if ((o.status === "active" || o.status === "dormant") && this.seen(o, ctx) && (x.conflictWith?.includes(o.id) || o.conflictWith?.includes(x.id))) group.add(o);
    group.delete(item);
    return [...group];
  }

  /** Of notes that disagree, the person keeps this one: the others are no longer used, and stay as history for a while. */
  async settle(keep: string, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(keep, ctx, (shard, item) => {
      if (item.status !== "active") return false;
      const now = this.now();
      for (const old of this.rivals(shard, item, ctx)) {
        shard.log.push({ id: this.newId(), at: now, op: "supersede", itemId: old.id, by: "person", before: deepCopy(old) });
        old.status = "superseded";
        old.supersededBy = item.id;
        old.supersededAt = now;
        old.conflictWith = undefined;
      }
      item.conflictWith = undefined;
      this.vouch(item, now);
      shard.log.push({ id: this.newId(), at: now, op: "accept", itemId: item.id, by: "person" });
      return true;
    }));
  }

  /** Notes that seemed to disagree are all right: they stay, and are not asked about again. */
  async bothRight(id: string, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (shard, item) => {
      const now = this.now();
      for (const i of [item, ...this.rivals(shard, item, ctx)]) {
        i.conflictWith = undefined;
        this.vouch(i, now);
        shard.log.push({ id: this.newId(), at: now, op: "accept", itemId: i.id, by: "person" });
      }
      return true;
    }));
  }

  /**
   * Use a note that had faded or been replaced again. The note that took its place is put aside instead, so the two do not
   * both stand; a tidy's note stays, because it also holds others.
   */
  async useAgain(id: string, ctx: MemoryContext): Promise<boolean> {
    return !!(await this.mutate(id, ctx, (shard, item) => {
      if (item.status !== "dormant" && item.status !== "superseded") return false;
      const now = this.now();
      const by = item.supersededBy ? shard.items.find((i) => i.id === item.supersededBy) : undefined;
      if (by && by.status === "active" && by.author !== "dream") {
        shard.log.push({ id: this.newId(), at: now, op: "supersede", itemId: by.id, by: "person", before: deepCopy(by) });
        by.status = "superseded";
        by.supersededBy = item.id;
        by.supersededAt = now;
      }
      item.status = "active";
      item.dormantAt = item.supersededBy = item.supersededAt = undefined;
      this.vouch(item, now);
      shard.log.push({ id: this.newId(), at: now, op: "revive", itemId: id, by: "person" });
      return true;
    }));
  }

  private async everything(ctx: MemoryContext): Promise<Map<string, MemoryItem>> {
    const locs: Loc[] = [...this.visibleLocs(ctx), ...(await this.projects()).filter((p) => p !== ctx.project).map((p): Loc => ({ scope: "project", id: p }))];
    const shards = await Promise.all(locs.map((l) => this.load(l)));
    return new Map(shards.flatMap((s) => s.items.map((i) => [i.id, deepCopy(i)] as const)));
  }

  /**
   * Runs one of the person's changes and says what it did to the notes, so the sheet can offer Undo for any of them, a
   * forgotten note included. The answer is for the caller's memory only: nothing here is stored.
   */
  async tracked<T>(ctx: MemoryContext, change: () => Promise<T>): Promise<{ result: T; undo?: MemoryUndo }> {
    await this.migrate();
    const before = await this.everything(ctx);
    const result = await change();
    const after = await this.everything(ctx);
    const changes: MemoryUndo["changes"] = [];
    for (const [id, was] of before) {
      const is = after.get(id);
      if (!is || !sameNote(was, is)) changes.push({ id, before: was, ...(is ? { after: is } : {}) });
    }
    for (const [id, is] of after) if (!before.has(id)) changes.push({ id, after: is });
    return { result, ...(changes.length ? { undo: { changes } } : {}) };
  }

  /** Takes a tracked change back. A note that has changed again since is left as it is. Returns how many notes were put back. */
  async putBack(undo: MemoryUndo, ctx: MemoryContext): Promise<number> {
    await this.migrate();
    return this.serial(async () => {
      const locs: Loc[] = [...this.visibleLocs(ctx), ...(await this.projects()).filter((p) => p !== ctx.project).map((p): Loc => ({ scope: "project", id: p }))];
      const key = (i: MemoryItem) => locKey({ scope: i.scope, id: i.scopeId });
      // A note may have come from a scope that held nothing else and is not listed here any more.
      for (const { before } of undo.changes) if (before && !locs.some((l) => locKey(l) === key(before))) locs.push({ scope: before.scope, id: before.scopeId });
      const shards = await Promise.all(locs.map(async (loc) => ({ loc, shard: await this.load(loc), changed: false })));
      let n = 0;
      for (const { id, before, after } of undo.changes) {
        const at = shards.find((s) => s.shard.items.some((i) => i.id === id));
        const cur = at?.shard.items.find((i) => i.id === id);
        if (after ? !cur || !sameNote(cur, after) : cur) continue;
        const home = before && shards.find((s) => locKey(s.loc) === key(before));
        if (before && !home) continue;
        const where = at && cur ? at.shard.items.indexOf(cur) : -1;
        if (at && cur) {
          at.shard.items.splice(where, 1);
          at.changed = true;
        }
        if (before && home) {
          home.shard.items.splice(at === home ? where : 0, 0, deepCopy(before));
          const mark = forgottenMark(before.text);
          if (home.shard.forgotten) home.shard.forgotten = home.shard.forgotten.filter(([t]) => t !== mark);
          if (home.shard.declined) home.shard.declined = home.shard.declined.filter(([t]) => t !== mark);
          home.changed = true;
        }
        n++;
      }
      // The scopes a note goes back to are written first: a write that fails half way leaves two copies, never none.
      const gains = (s: (typeof shards)[number]) => undo.changes.some((c) => c.before && key(c.before) === locKey(s.loc));
      for (const s of [...shards].sort((a, b) => Number(gains(b)) - Number(gains(a)))) if (s.changed) await this.store(s.loc, s.shard, { aboutMe: true });
      return n;
    });
  }

  /** Forget everything in a scope (the sheet's "Clear"). */
  async clear(scope: ScopeKind, ctx: MemoryContext, o: { type?: MemoryType } = {}): Promise<number> {
    await this.migrate();
    return this.serial(async () => {
      const loc: Loc = scope === "person" ? { scope } : scope === "workspace" ? { scope } : scope === "project" ? { scope, id: ctx.project } : { scope, id: ctx.chatId };
      if ((scope === "project" && !ctx.project) || (scope === "chat" && !ctx.chatId)) return 0;
      const shard = await this.load(loc);
      const before = shard.items.length;
      // The person asked for all of it to go, so what cannot be read goes too.
      if (!o.type) { this.unread.delete(shard); this.odd.delete(shard); }
      shard.items = o.type ? shard.items.filter((i) => i.type !== o.type) : [];
      shard.log = shard.log.filter((e) => shard.items.some((i) => i.id === e.itemId));
      await this.store(loc, shard, { aboutMe: true });
      return before - shard.items.length;
    });
  }

  /** Undo the change a log id names (the Undo chip): an add is forgotten, an edit or a replacement is restored. */
  async undo(logId: string, ctx: MemoryContext): Promise<boolean> {
    await this.migrate();
    return this.serial(async () => {
      const locs: Loc[] = [...this.visibleLocs(ctx), ...(await this.projects()).filter((p) => p !== ctx.project).map((p): Loc => ({ scope: "project", id: p }))];
      for (const loc of locs) {
        const shard = await this.load(loc);
        const e = shard.log.find((x) => x.id === logId);
        if (!e) continue;
        if (e.op === "add") {
          shard.items = shard.items.filter((i) => i.id !== e.itemId);
          dropParts(shard, { ids: new Set([e.itemId]) }, this.tz);
          for (const i of shard.items) {
            if (i.supersededBy === e.itemId) { i.status = "active"; i.supersededBy = undefined; i.supersededAt = undefined; }
            if (i.conflictWith?.includes(e.itemId)) i.conflictWith = i.conflictWith.filter((x) => x !== e.itemId);
          }
          shard.log = shard.log.filter((x) => x.itemId !== e.itemId);
        } else if ((e.op === "edit" || e.op === "supersede") && e.before) {
          const at = shard.items.findIndex((i) => i.id === e.itemId);
          if (at >= 0) shard.items[at] = e.before;
          else shard.items.unshift(e.before);
          shard.log = shard.log.filter((x) => x.id !== logId);
        } else if (e.op === "back" && e.before) {
          // Customs (labs): a brought note sent back comes back into the Room it was brought into, exactly as it was,
          // unless that Room already holds it again (brought once more since).
          const was = e.before;
          const again = shard.items.some((i) => i.id === was.id || (i.room === was.room && i.brought?.itemId === was.brought?.itemId && (i.status === "active" || i.status === "dormant")));
          if (!again) shard.items.unshift(was);
          shard.log = shard.log.filter((x) => x.id !== logId);
        } else continue;
        await this.store(loc, shard, { aboutMe: true });
        return true;
      }
      return false;
    });
  }

  // ---------------------------------------------------------------- the Dream pass (design 6.3)

  /** The shards one pass tidies: the person's own (never from an organisation's workspace, D19), the workspace, the open project. */
  private dreamLocs(ctx: MemoryContext): Loc[] {
    const out: Loc[] = [];
    if (this.hasPerson && !ctx.org) out.push({ scope: "person" });
    out.push({ scope: "workspace" });
    if (ctx.project) out.push({ scope: "project", id: ctx.project });
    return out;
  }

  /** Has this workspace gone a day (`dreamEveryHours`) without a tidy? */
  async dreamDue(): Promise<boolean> {
    if (this.cfg.dream === "off") return false;
    await this.migrate();
    const ws = await this.load({ scope: "workspace" });
    return this.now() - (ws.dreamedAt ?? 0) >= this.cfg.dreamEveryHours * 3_600_000;
  }

  /** The active notes a pass may read. */
  async dreamPool(ctx: MemoryContext): Promise<MemoryItem[]> {
    await this.migrate();
    const shards = await Promise.all(this.dreamLocs(ctx).map((loc) => this.load(loc)));
    // One compartment per pass (Customs, labs): the shared notes when there is no Room, else that Room's own.
    return shards.flatMap((s) => s.items.filter((i) => i.status === "active" && !i.digest && this.visible(i, ctx) && sameRoom(i, ctx.room) && this.usable(i)));
  }

  /**
   * Apply what a pass asked for. The plan is checked here, against the notes as they are now (they may have changed while
   * the model was thinking), so nothing reaches storage that `vetDream` would not allow. `mode: "propose"` turns merges,
   * rewrites and broader notes into proposals that wait in the sheet; words to find a note by and what it is about change
   * no wording and are applied either way; nothing is retired. Every change carries `run`, so `undoRun` takes back the pass.
   */
  async dreamApply(plan: DreamPlan, ctx: MemoryContext, o: { run: string; shown?: string[]; mode?: "apply" | "propose" }): Promise<DreamResult> {
    const res: DreamResult = { run: o.run, applied: [], proposed: [], dropped: [], pages: [] };
    if (await this.off(ctx)) return res;
    await this.migrate();
    const mode = o.mode ?? "apply";
    const later: Extract<DreamOp, { op: "generalise" }>[] = [];
    const pool = new Map<string, MemoryItem>();

    await this.serial(async () => {
      const now = this.now();
      const shards: { loc: Loc; shard: Shard; changed: boolean }[] = [];
      for (const loc of this.dreamLocs(ctx)) shards.push({ loc, shard: await this.load(loc), changed: false });
      // History (design 6.6). First a checkpoint: whatever changed since the last commit, under the names of whoever
      // changed it, dated just before the pass so the pass's own commit reads as the later one.
      const hists = new Map<Shard, { hist: History; dirty: boolean }>();
      const checkpoint = this.newId();
      for (const s of shards) {
        const hist = await this.loadHist(s.loc);
        if (!hist) continue;
        const entries = this.tree(s.shard, now, ctx);
        const moved = new Set(diffHead(hist.head, entries).map((c) => c.itemId));
        const since = Math.max(s.shard.dreamedAt ?? 0, hist.commits.length ? hist.commits[hist.commits.length - 1].at : 0);
        // The change log names who touched the notes that differ (a change in the same instant as the last pass
        // counts: it differs from what that pass recorded); fading and lapsing have no author but the agent.
        const by = [...new Set(s.shard.log.filter((e) => e.at >= since && e.by !== "dream" && moved.has(e.itemId)).map((e) => e.by))].sort().join(", ") || "agent";
        hists.set(s.shard, { hist, dirty: !!commitTree(hist, entries, { id: checkpoint, at: now - 1, by }) });
      }
      // One compartment (Customs, labs): a pass never merges a Room's note with a shared one or another Room's.
      const visible = shards.flatMap((s) => s.shard.items.filter((i) => this.visible(i, ctx) && sameRoom(i, ctx.room)));
      for (const i of visible) pool.set(i.id, deepCopy(i));
      const vetted = vetDream(plan, visible, this.cfg, o.shown);
      res.dropped.push(...vetted.dropped);
      const home = (id: string) => shards.find((s) => s.shard.items.some((i) => i.id === id));
      const log = (s: Shard, op: LogEntry["op"], item: MemoryItem, before?: MemoryItem) =>
        s.log.push({ id: this.newId(), at: now, op, itemId: item.id, by: "dream", run: o.run, ...(before ? { before } : {}) });
      const source = (src: MemoryItem[]): Source => {
        const web = [...new Set(src.flatMap((i) => i.source.web ?? []))].slice(0, 3);
        const tools = [...new Set(src.flatMap((i) => i.source.tools ?? []))].slice(0, 3);
        return { kind: "run", at: now, runId: o.run, ...(web.length ? { web } : {}), ...(src.some((i) => i.source.flagged) ? { flagged: true } : {}), ...(tools.length ? { tools } : {}) };
      };
      /** A note that waits for a yes; accepting it replaces the notes it names (`accept`). */
      const propose = (h: { shard: Shard; changed: boolean }, op: DreamOp, src: MemoryItem[], text: string, aliases: string[] | undefined, why: string) => {
        const nt = normalize(text);
        if (h.shard.declined?.some(([t, until]) => (t === nt || t === forgottenMark(text)) && until > now)) return void res.dropped.push({ op, why: "you declined that earlier" });
        if (h.shard.items.some((i) => i.status === "proposed" && normalize(i.text) === nt)) return void res.dropped.push({ op, why: "it is already waiting for you" });
        if (h.shard.items.length >= this.cfg.maxItemsPerScope) return void res.dropped.push({ op, why: "this memory is full" });
        const item = this.make({ type: src[0].type, text, scope: src[0].scope, scopeId: src[0].scopeId, author: "dream", source: source(src), chats: [...new Set(src.flatMap((i) => i.chats))], status: "proposed", now, importance: Math.max(...src.map((i) => i.importance)), aliases, about: src.find((i) => i.about)?.about, room: roomTag(src[0]) });
        item.origin = deepCopy(src[0].origin);
        item.why = why;
        item.conflictWith = src.map((i) => i.id);
        h.shard.items.unshift(item);
        log(h.shard, "add", item);
        h.changed = true;
        res.proposed.push(op);
      };
      const said = (src: MemoryItem[]) => src.map((i) => `“${i.text.slice(0, 80)}”`).join(", ");

      for (const op of vetted.ops) {
        if (op.op === "generalise") {
          later.push(op);
          continue;
        }
        // Every id was vetted against these same shards; a miss would mean a note went while the pass ran.
        const ids = op.op === "merge" ? op.ids : [op.id];
        const h = home(ids[0]);
        const notes = ids.flatMap((id) => h?.shard.items.find((i) => i.id === id) ?? []);
        if (!h || notes.length !== ids.length) {
          res.dropped.push({ op, why: "the note is no longer there" });
          continue;
        }
        // Notes saved before a site was listed are not merged or reworded into new ones.
        if ((op.op === "merge" || op.op === "rewrite") && notes.some((i) => i.source.web?.some((w) => hostIsNever(w, this.cfg.neverRememberHosts)))) {
          res.dropped.push({ op, why: "you asked Mini never to remember anything from a site these notes came from" });
          continue;
        }
        switch (op.op) {
          case "merge": {
            const src = notes;
            const aliases = mergeAliases(cleanAliases(src.flatMap((i) => i.aliases ?? []), op.text), op.aliases ?? []);
            if (mode === "propose") {
              propose(h, op, src, op.text, aliases, `Tidying up: one note in place of ${said(src)}.`);
              break;
            }
            if (h.shard.items.length >= this.cfg.maxItemsPerScope) {
              res.dropped.push({ op, why: "this memory is full" });
              break;
            }
            const item = this.make({ type: src[0].type, text: op.text, scope: src[0].scope, scopeId: src[0].scopeId, author: "dream", source: source(src), chats: [...new Set(src.flatMap((i) => i.chats))], status: "active", now, importance: Math.max(...src.map((i) => i.importance)), aliases, about: src.find((i) => i.about)?.about, room: roomTag(src[0]) });
            item.origin = deepCopy(src[0].origin);
            item.uses = Math.max(...src.map((i) => i.uses));
            const used = Math.max(...src.map((i) => i.lastUsedAt ?? 0));
            if (used) item.lastUsedAt = used;
            const ids = new Set(op.ids);
            const still = [...new Set(src.flatMap((i) => i.conflictWith ?? []))].filter((id) => !ids.has(id));
            if (still.length) item.conflictWith = still;
            if (!src.some((i) => unconfirmed(i) || pageTask(i))) item.cleared = now;
            for (const old of src) {
              log(h.shard, "supersede", old, deepCopy(old));
              old.status = "superseded";
              old.supersededBy = item.id;
              old.supersededAt = now;
            }
            h.shard.items.unshift(item);
            log(h.shard, "add", item);
            h.changed = true;
            res.applied.push(op);
            break;
          }
          case "rewrite": {
            const item = notes[0];
            if (mode === "propose") {
              propose(h, op, [item], op.text, mergeAliases(cleanAliases(item.aliases ?? [], op.text), op.aliases ?? []), `Tidying up: a shorter way to say ${said([item])}.`);
              break;
            }
            log(h.shard, "edit", item, deepCopy(item));
            item.text = op.text;
            item.updatedAt = now;
            const aliases = mergeAliases(cleanAliases(item.aliases ?? [], op.text), op.aliases ?? []);
            if (aliases) item.aliases = aliases;
            else delete item.aliases;
            h.changed = true;
            res.applied.push(op);
            break;
          }
          case "alias": {
            const item = notes[0];
            log(h.shard, "alias", item, deepCopy(item));
            item.aliases = mergeAliases(item.aliases, op.aliases);
            h.changed = true;
            res.applied.push(op);
            break;
          }
          case "about": {
            const item = notes[0];
            log(h.shard, "alias", item, deepCopy(item));
            item.about = op.about;
            h.changed = true;
            res.applied.push(op);
            break;
          }
          case "retire": {
            if (mode === "propose") {
              res.dropped.push({ op, why: "nothing is retired while the tidy only proposes" });
              break;
            }
            const item = notes[0];
            log(h.shard, "retire", item, deepCopy(item));
            item.status = "dormant";
            item.dormantAt = now;
            h.changed = true;
            res.applied.push(op);
            break;
          }
        }
      }

      // The one-pager (design 6.4), from the notes as the pass left them. Only when the pass applies: a summary nobody
      // said yes to does not reach a prompt, and the plain page is used meanwhile.
      const wrote = new Map<Shard, PageScope>();
      // A one-pager is shared by every Room, so only a pass over the shared notes writes one (the hallway's pass is one).
      if (mode === "apply" && (!ctx.room || isHallway(ctx.room))) {
        for (const s of shards) {
          const scope = PAGE_SCOPES.find((x) => x === s.loc.scope);
          if (!scope || plan.pages[scope] === undefined) continue;
          const page = writePage(plan.pages[scope], s.shard.items.filter((i) => this.visible(i, ctx) && sameRoom(i, ctx.room) && !unconfirmed(i)), now, o.run); // a summary would lose the "unconfirmed" on a note
          if (!page) continue;
          s.shard.page = page;
          wrote.set(s.shard, scope);
        }
      }

      for (const s of shards) {
        // Stamped even when nothing changed, so a quiet memory is not tidied again within the day.
        s.shard.dreamedAt = now;
        const h = hists.get(s.shard);
        // The pass's own commit carries its run, which is what "Undo this tidy" takes back.
        const made = h && commitTree(h.hist, this.tree(s.shard, now, ctx), { id: o.run, at: now, by: "dream", message: "Tidy", run: o.run });
        try {
          await this.store(s.loc, s.shard, h && (h.dirty || made) ? { hist: h.hist } : {});
          const scope = wrote.get(s.shard);
          if (scope && s.shard.page) res.pages.push(scope);
        } catch (e) {
          // A shard that cannot be written (the person's store refused, or it is full) loses this pass's changes, not the pass.
          if (s.changed) {
            const lost = (list: DreamOp[]) => list.filter((op) => op.op !== "generalise" && s.shard.items.some((i) => i.id === (op.op === "merge" ? op.ids[0] : op.id)));
            for (const op of [...lost(res.applied), ...lost(res.proposed)]) res.dropped.push({ op, why: (e as Error).message });
            res.applied = res.applied.filter((op) => !lost([op]).length);
            res.proposed = res.proposed.filter((op) => !lost([op]).length);
          }
        }
      }
    });

    // A broader note is a new note: it goes through `save` like anything the agent learns (D17), outside the lock `save` takes.
    for (const op of later) {
      const src = op.from.map((id) => pool.get(id)).filter((i): i is MemoryItem => !!i);
      const one = src.every((i) => i.scope === src[0].scope && (i.scopeId ?? "") === (src[0].scopeId ?? ""));
      const web = webHostsSeen(src.flatMap((i) => i.source.web ?? []));
      const tools = [...new Set(src.flatMap((i) => i.source.tools ?? []))].slice(0, 3);
      const r = await this.save(
        { text: op.text, type: op.type, ...(one && src[0].scope !== "chat" ? { scope: src[0].scope } : {}), ...(op.aliases ? { aliases: op.aliases } : {}), importance: Math.max(...src.map((i) => i.importance)) },
        ctx,
        { author: "dream", runId: o.run, ...(web.length ? { web } : {}), ...(tools.length ? { tools } : {}), ...(src.some((i) => i.source.flagged) ? { flagged: true } : {}), ...(src.length && !src.some((i) => unconfirmed(i) || pageTask(i)) ? { confirmed: true } : {}), ...(mode === "propose" ? { hold: `Tidying up: a broader note drawn from ${src.map((i) => `“${i.text.slice(0, 80)}”`).join(", ")}.` } : {}) },
      );
      if (r.status === "saved") res.applied.push(op);
      else if (r.status === "proposed") res.proposed.push(op);
      else res.dropped.push({ op, why: r.status === "duplicate" ? "there is already a note that says so" : r.reason ?? "it was refused" });
    }
    // Broader notes were saved after the pass's commit: they join it (same id, so the log shows one commit).
    if (later.some((op) => res.applied.includes(op))) {
      await this.serial(async () => {
        const now = this.now();
        for (const loc of this.dreamLocs(ctx)) await this.record(loc, await this.load(loc), ctx, { id: o.run, at: now, by: "dream", message: "Tidy", run: o.run });
      });
    }
    return res;
  }

  /** The passes still in the change log, newest first, for the sheet's history. */
  async dreamRuns(ctx: MemoryContext): Promise<DreamRun[]> {
    await this.migrate();
    const runs = new Map<string, DreamRun>();
    for (const loc of this.dreamLocs(ctx)) {
      const s = await this.load(loc);
      for (const e of s.log) {
        if (!e.run || e.by !== "dream") continue;
        const r = runs.get(e.run) ?? { run: e.run, at: e.at, changes: 0 };
        r.at = Math.max(r.at, e.at);
        // A merge logs each note it replaced and the note it made; count it once.
        if (e.op !== "supersede") r.changes += 1;
        runs.set(e.run, r);
      }
    }
    return [...runs.values()].sort((a, b) => b.at - a.at);
  }

  /**
   * Take back one whole pass: merged and reworded notes return as they were, new notes go. A note the person has changed,
   * pinned or forgotten since is left as they made it; forgetting is never undone.
   */
  async undoRun(run: string, ctx: MemoryContext): Promise<number> {
    await this.migrate();
    return this.serial(async () => {
      let undone = 0;
      const back = this.newId();
      for (const loc of this.dreamLocs(ctx)) {
        const shard = await this.load(loc);
        const mine = shard.log.filter((e) => e.run === run && e.by === "dream");
        const wrote = shard.page?.run === run;
        if (!mine.length && !wrote) continue;
        if (wrote) delete shard.page;
        const find = (id: string) => shard.items.find((i) => i.id === id);
        /** Has anything outside this pass changed the note since? The log only grows at its end, so order tells. */
        const touched = (e: LogEntry) => shard.log.slice(shard.log.indexOf(e) + 1).some((x) => x.itemId === e.itemId && x.run !== run && (x.op === "edit" || x.op === "pin" || x.op === "accept" || x.op === "supersede"));
        /** New notes the person has since made their own: they stay, and so does what they replaced. */
        const kept = new Set(mine.filter((e) => e.op === "add" && (find(e.itemId)?.pinned || touched(e))).map((e) => e.itemId));
        const gone = new Set<string>();
        for (const e of [...mine].reverse()) {
          const cur = find(e.itemId);
          if (e.op === "add") {
            if (kept.has(e.itemId)) continue;
            if (cur) {
              shard.items = shard.items.filter((i) => i.id !== e.itemId);
              for (const i of shard.items) if (i.conflictWith?.includes(e.itemId)) i.conflictWith = i.conflictWith.filter((x) => x !== e.itemId);
              gone.add(e.itemId);
              undone += 1;
            }
          } else if (e.before && cur) {
            if (e.op === "supersede") {
              // Only a note this undo has just removed gives its sources back; one the person forgot does not.
              if (cur.status !== "superseded" || !cur.supersededBy || !gone.has(cur.supersededBy)) continue;
            } else {
              if (cur.pinned || touched(e)) continue;
              undone += 1;
            }
            shard.items[shard.items.indexOf(cur)] = e.before;
          }
        }
        const done = new Set(mine.filter((e) => !(e.op === "add" && kept.has(e.itemId))).map((e) => e.id));
        shard.log = shard.log.filter((e) => !done.has(e.id));
        try {
          await this.store(loc, shard);
          await this.record(loc, shard, ctx, { id: back, at: this.now(), by: "person", message: "Took back a tidy" });
        } catch {
          // a store that refuses the write keeps the pass as it was
        }
      }
      return undone;
    });
  }

  /** The injected items were used by a task that finished: reinforce them. */
  async noteUsed(ids: string[], ctx: MemoryContext): Promise<void> {
    if (!ids.length) return;
    const want = new Set(ids);
    await this.migrate();
    await this.serial(async () => {
      const now = this.now();
      // an organization's chat does not write into the person's own store
      const locs = this.visibleLocs(ctx).filter((loc) => loc.scope !== "person" || !ctx.org);
      const shards = await Promise.all(locs.map((loc) => this.load(loc)));
      for (const [k, loc] of locs.entries()) {
        const shard = shards[k];
        let changed = false;
        for (const i of shard.items) {
          if (!want.has(i.id)) continue;
          i.lastUsedAt = now;
          i.uses = Math.min(1_000_000, i.uses + 1);
          if (i.status === "dormant") { i.status = "active"; i.dormantAt = undefined; }
          changed = true;
        }
        if (changed) await this.store(loc, shard, { aboutMe: true }).catch(() => undefined);
      }
    });
  }

  // ---------------------------------------------------------------- deleting a chat (DC3)

  /** What only this chat taught (what deleting it would forget). */
  async learnedFrom(chatId: string, ctx: MemoryContext): Promise<MemoryItem[]> {
    await this.migrate();
    const out: MemoryItem[] = [];
    for (const loc of await this.chatLocs(ctx)) {
      const s = await this.load(loc);
      out.push(...s.items.filter((i) => !i.digest && this.onlyFrom(i, chatId)));
    }
    const chatShard = await this.load({ scope: "chat", id: chatId });
    out.push(...chatShard.items);
    return out;
  }

  private async chatLocs(ctx: MemoryContext, strict = false): Promise<Loc[]> {
    const projects = await this.projects(strict);
    return [...(this.hasPerson ? [{ scope: "person" } as Loc] : []), { scope: "workspace" }, ...projects.map((p): Loc => ({ scope: "project", id: p })), ...(ctx.project && !projects.includes(ctx.project) ? [{ scope: "project", id: ctx.project } as Loc] : [])];
  }

  private onlyFrom(i: MemoryItem, chatId: string): boolean {
    return i.chats.length > 0 && i.chats.every((c) => c === chatId) && !i.pinned && i.author !== "person";
  }

  /**
   * The chat is being deleted: forget what only it taught (its episodes, proposals and notes the agent took from it), let
   * go of what other chats also taught, and bring back anything its teaching had replaced. `forget: false` only detaches.
   */
  async forgetChat(chatId: string, ctx: MemoryContext, o: { forget?: boolean; strict?: boolean } = {}): Promise<ChatForget> {
    await this.migrate();
    return this.serial(async () => {
      const forget = o.forget ?? this.cfg.forgetWithChat;
      const res: ChatForget = { forgotten: [], revived: 0, detached: 0 };
      // The chat's own working notes die with it.
      const own = await this.load({ scope: "chat", id: chatId }, o.strict);
      res.forgotten.push(...own.items);
      await this.kv.delete?.(KEY.chat(chatId));
      await this.kv.delete?.(KEY.chat(chatId) + ".x");
      for (const loc of await this.chatLocs(ctx, o.strict)) {
        const shard = await this.load(loc, o.strict);
        const gone = new Set<string>();
        const stay = new Set<string>();
        for (const i of shard.items) {
          if (i.digest || !i.chats.includes(chatId)) continue;
          if (forget && this.onlyFrom(i, chatId)) {
            gone.add(i.id);
            res.forgotten.push(i);
          } else {
            stay.add(i.id);
            i.chats = i.chats.filter((c) => c !== chatId);
            res.detached++;
          }
        }
        // Digests are rebuilt without what only this chat did; a task that stays keeps its line.
        const rerolled = dropParts(shard, { ids: gone, chat: chatId, forget, keep: stay }, this.tz);
        if (!gone.size && !res.detached && !rerolled) continue;
        shard.items = shard.items.filter((i) => !gone.has(i.id));
        for (const i of shard.items) {
          if (i.supersededBy && gone.has(i.supersededBy)) {
            i.status = "active";
            i.supersededBy = undefined;
            i.supersededAt = undefined;
            res.revived++;
          }
          if (i.conflictWith?.some((x) => gone.has(x))) i.conflictWith = i.conflictWith.filter((x) => !gone.has(x));
        }
        shard.log = shard.log.filter((e) => !gone.has(e.itemId) && !(e.before && gone.has(e.before.id)));
        if (o.strict) await this.store(loc, shard, { aboutMe: true });
        else await this.store(loc, shard, { aboutMe: true }).catch(() => undefined);
      }
      return res;
    });
  }

  // ---------------------------------------------------------------- export

  /** Everything the chat can see (or one scope) as Markdown or JSON, for the person to keep. */
  async export(ctx: MemoryContext, o: { scope?: ScopeKind; format: "markdown" | "json" }): Promise<string> {
    let items = await this.items(ctx, { all: true });
    if (o.scope) items = items.filter((i) => i.scope === o.scope);
    if (o.format === "json") return JSON.stringify({ exportedAt: new Date(this.now()).toISOString(), items }, null, 2);
    const by = new Map<string, MemoryItem[]>();
    for (const i of items) by.set(scopeLabel(i.scope, ctx), [...(by.get(scopeLabel(i.scope, ctx)) ?? []), i]);
    const lines = ["# Memory", ""];
    for (const [label, list] of by) {
      lines.push(`## ${label}`, "");
      for (const i of list) {
        const when = dayLabel(i.createdAt, this.tz);
        const flags = [i.type, i.status !== "active" ? i.status : "", i.pinned ? "pinned" : "", `${i.author === "person" ? "you added" : i.author === "import" ? "imported" : "learned by the agent"} ${when}`].filter(Boolean).join(", ");
        lines.push(`- ${i.type === "episode" ? `${i.text}${i.detail ? ` → ${i.detail}` : ""}` : i.text} _(${flags})_`);
      }
      lines.push("");
    }
    return lines.join("\n");
  }

  /** Token cost of an item as the prompt shows it (used by the budgets). */
  static cost(text: string): number {
    return tokenEstimate(text);
  }
}

interface LegacyTask {
  id?: string;
  at?: number;
  prompt: string;
  outcome?: string;
  runId?: string;
  kept?: boolean;
  expiresAt: number;
}

function clampInt(v: unknown, lo: number, hi: number, d: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : d;
  return Math.max(lo, Math.min(hi, n));
}
