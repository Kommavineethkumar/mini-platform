// Named projects in storage.kv, with migration from blueprint drafts and an in-memory fallback.
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { type AppMark, markOf, sameMark } from "./appIcon";
import { packDraft } from "./app/pack";
import { bothSides, oneOrder } from "./bothSides";
import { revive } from "./edit";
import { cannotRead } from "./keptValue";
import { askTitle } from "./neverMade";
import { uniqueId } from "./visual";
import type { Draft } from "./types";

export interface KvLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  /** Writes `next` only while `expected` is what is stored (undefined: nothing). Undefined, or no such call, on a host too old for it. */
  compareExchange?(key: string, expected: unknown, next: unknown): Promise<boolean | undefined>;
}

export interface ProjectInfo {
  id: string;
  name: string;
  blueprint: string;
  updatedAt: number;
  /** When it was first kept, for the "New" mark on Start. Absent on apps kept before Builder noted it. */
  createdAt?: number;
  /** The project this one was copied from with Try another way (core/another.ts), when it is a copy. */
  copyOf?: string;
  /** What its icon is drawn from (core/appIcon.ts), once there is an app. Absent on apps kept before Builder noted it. */
  mark?: AppMark;
  /** What was asked for, as a title, while there is no app (core/neverMade.ts). */
  ask?: string;
}
const PROJECTS = "builder:projects:v2";
/** A change an agent wrote for an app that is made already (core/appChange.ts): beside the app, so an open Builder never saves over it. */
export const changeKey = (projectId: string) => `builder:change:${projectId}`;
/** What Builder has of an app or a change it was cut off from (core/app/unfinished.ts): beside the app, never in it. */
export const unfinishedKey = (projectId: string) => `builder:unfinished:${projectId}`;
/** The rows of the spreadsheet an app was made from (core/keptRows.ts): beside the app, never in it. */
export const ROWS_KEY = "builder:rows:";
export const CURRENT_KEY = "builder:current";
const CURRENT = CURRENT_KEY;
/** Apps that went to another workspace (core/carryMove.ts): each is out of the list, with everything it had still under its own keys. */
export const AWAY_KEY = "builder:away:v1";
/** Said instead of opening one: opened, the next save would put it in the list again. */
export const AWAY_WORDS = "This app was moved to another workspace.";
/** How old a project's `updatedAt` may get before a save refreshes it in the list. */
const PROJECT_TOUCH_MS = 60_000;
const draftKey = (bp: string) => `builder:draft:${bp}`;

function isProjectInfo(value: unknown): value is ProjectInfo {
  return (
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    "name" in value &&
    "blueprint" in value &&
    "updatedAt" in value &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.blueprint === "string" &&
    typeof value.updatedAt === "number"
  );
}

const parseProjects = (raw: unknown): ProjectInfo[] =>
  Array.isArray(raw) ? raw.filter(isProjectInfo) : [];

/** The list for a change. An app is found by its row alone, so a list that cannot be read is not written over, and a row that cannot stays in it (`rest`). */
function projectsToChange(raw: unknown): { list: ProjectInfo[]; rest: ProjectInfo[] } {
  if (raw !== undefined && raw !== null && !Array.isArray(raw)) throw cannotRead("The list of your apps");
  return { list: parseProjects(raw), rest: Array.isArray(raw) ? raw.filter((row) => row !== null && !isProjectInfo(row)) : [] };
}
/** The ids of the apps that are away. */
export const awayIds = (raw: unknown): string[] => (Array.isArray(raw) ? raw : []).flatMap((a: { app?: unknown; back?: unknown } | null) => (typeof a?.app === "string" && a.back === undefined ? [a.app] : []));
/** A kept app, or nothing when there is one and it cannot be read: opened as an empty one, the next change would be saved over it. */
function reviveKept(raw: unknown): Draft | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const d = revive(raw, DEFAULT_BLUEPRINT), app = (raw as { app?: unknown }).app;
  return app && !d.app ? null : d;
}

/** A kept app to change, or an error that says nothing was changed. */
export function keptToChange(raw: unknown): Draft {
  const d = reviveKept(raw);
  if (!d) throw cannotRead("This app");
  return d;
}
/** Whether a kept draft is this one, once it went through storage. */
const sameDraft = (kept: Draft, d: Draft): boolean => JSON.stringify(kept) === JSON.stringify(revive(JSON.parse(JSON.stringify(d)), DEFAULT_BLUEPRINT));

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  return "storage rejected the write";
}

/** A new project with nothing in it yet, not kept anywhere. */
export const newProject = (name: string, bp: string, projectId: string): Draft & { projectId: string } => ({
  ...draftOf(bp), projectId, id: `com.acme.project${projectId.replace(/[^a-z0-9]/gi, "").toLowerCase()}`, name,
});

/** What an app had beside its draft when it was deleted, for Undo (`Store.putBack`). */
export interface Removed {
  row?: ProjectInfo;
  /** What was left of a turn that was cut off (core/app/unfinished.ts). */
  unfinished?: unknown;
  /** Builder would have opened on it. */
  current?: true;
}

export class Store {
  private saves: Promise<void> = Promise.resolve();
  private memory = new Map<string, unknown>();
  private dirty = new Set<string>();
  private pendingProjects = new Map<string, ProjectInfo>();
  /** Deleted, and their row is still in the list because writing it failed. */
  private goneProjects = new Set<string>();
  private readFailed = false;
  private lastError: string | null = null;
  private listeners = new Set<() => void>();
  private lastNotifiedDurable: boolean;
  private lastNotifiedError: string | null = null;

  constructor(private kv: KvLike | null) {
    this.lastNotifiedDurable = kv !== null;
  }

  /** True when KV storage is present and no session edits or read errors remain unpersisted. */
  get durable(): boolean {
    return this.kv !== null && !this.readFailed && this.dirty.size === 0 && this.pendingProjects.size === 0 && this.goneProjects.size === 0;
  }

  /** Plain-text reason for the latest persistence failure when KV is present and not durable. */
  get persistenceError(): string | null {
    return this.kv !== null && !this.durable ? this.lastError : null;
  }

  /** Whether something the person made is only in this window, because writing it failed. */
  get unsaved(): boolean {
    return this.persistenceError !== null && (this.dirty.size > 0 || this.pendingProjects.size > 0);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.durable) this.lastError = null;
    const durable = this.durable;
    const error = this.persistenceError;
    if (durable === this.lastNotifiedDurable && error === this.lastNotifiedError) return;
    this.lastNotifiedDurable = durable;
    this.lastNotifiedError = error;
    for (const listener of this.listeners) listener();
  }

  private enqueue<T>(op: () => Promise<T>): Promise<T> {
    const run = this.saves.then(op);
    this.saves = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private stageDirty(key: string, value: unknown): void {
    this.memory.set(key, value);
    this.dirty.add(key);
  }

  private async readRaw(key: string): Promise<unknown> {
    if (this.dirty.has(key) || !this.kv) {
      return this.memory.get(key);
    }
    try {
      const value = await this.kv.get(key);
      if (key === PROJECTS) this.memory.set(key, value);
      if (this.readFailed) {
        this.readFailed = false;
        this.notify();
      }
      return value;
    } catch (e) {
      this.readFailed = true;
      this.lastError = errorMessage(e);
      this.notify();
      return this.memory.get(key);
    }
  }

  private async writeKey(key: string, value: unknown): Promise<boolean> {
    this.memory.set(key, value);
    if (!this.kv) {
      this.dirty.add(key);
      return false;
    }
    try {
      await this.kv.set(key, value);
      this.dirty.delete(key);
      this.readFailed = false;
      return true;
    } catch (e) {
      this.dirty.add(key);
      this.lastError = errorMessage(e);
      return false;
    }
  }

  private async flushDirtyPayloads(): Promise<void> {
    if (!this.kv) return;
    for (const key of [...this.dirty]) {
      if (key === CURRENT) continue;
      await this.writeKey(key, this.memory.get(key));
    }
  }

  /** Writes everything whose write failed before: the drafts, then the list, then which one Builder opens on. */
  private async writeWaiting(): Promise<void> {
    await this.flushDirtyPayloads();
    await this.commitProjects();
    const current = this.memory.get(CURRENT);
    if (this.dirty.has(CURRENT) && typeof current === "string" && !this.dirty.has(current)) await this.writeKey(CURRENT, current);
  }

  /** Try again after storage failed: writes what is waiting, and reads the list when that was what failed. */
  retry(): Promise<void> {
    return this.enqueue(async () => {
      await this.writeWaiting();
      if (this.readFailed) await this.readRaw(PROJECTS);
      this.notify();
    });
  }

  private async readProjects(): Promise<ProjectInfo[]> {
    const stored = parseProjects(await this.readRaw(PROJECTS));
    return [...stored.filter((entry) => !this.pendingProjects.has(entry.id) && !this.goneProjects.has(entry.id)), ...this.pendingProjects.values()];
  }

  /** The blueprint the person was on, and its draft; the first blueprint when there is nothing yet. */
  async open(): Promise<Draft> {
    await this.saves;
    const current = await this.readRaw(CURRENT);
    const bp = typeof current === "string" ? current : DEFAULT_BLUEPRINT;
    if (bp.startsWith("project:")) {
      const raw = await this.readRaw(bp), kept = raw ? reviveKept(raw) : null;
      if (kept) return kept;
    }
    const raw = await this.readRaw(draftKey(bp));
    return raw ? revive(raw, bp) : draftOf(bp);
  }
  async load(bp: string): Promise<Draft> {
    await this.saves;
    const raw = await this.readRaw(draftKey(bp));
    return raw ? revive(raw, bp) : draftOf(bp);
  }
  /**
   * Keeps the draft, and answers with it as it was kept. `was` is the draft as this view last read or saved it: when another view of
   * Builder or Mini's Agent changed the app since, what they did is kept with it (core/bothSides.ts) and not written over.
   */
  save(d: Draft, was?: Draft): Promise<Draft> {
    return this.enqueue(async () => {
      const theirs = was?.projectId && was.projectId === d.projectId ? await this.changedSince(was) : null;
      const kept = was && theirs ? bothSides(was, d, theirs) : d;
      await this.saveDraft(kept);
      return kept;
    });
  }
  /** The project as storage has it, when that is no longer `was`. Null too when it cannot be read, or this view has a change that could not be written. */
  private async changedSince(was: Draft): Promise<Draft | null> {
    const key = `project:${was.projectId}`;
    if (!this.kv || this.dirty.has(key)) return null;
    let raw: unknown;
    try { raw = await this.kv.get(key); } catch { return null; }
    if (!raw || oneOrder(raw) === oneOrder(packDraft(was))) return null;
    const kept = reviveKept(raw);
    return kept && !sameDraft(kept, was) ? kept : null;
  }
  private rememberProject(entry: ProjectInfo): void {
    // The first time a project is kept is when it was made; later saves carry that time along, and old entries stay without one.
    const known = this.knownProject(entry.id);
    const createdAt = known ? known.createdAt : entry.updatedAt;
    if (typeof createdAt === "number") entry = { ...entry, createdAt };
    this.pendingProjects.delete(entry.id);
    this.pendingProjects.set(entry.id, entry);
    this.goneProjects.delete(entry.id);
  }

  private async commitProjects(): Promise<void> {
    if (!this.kv || (!this.pendingProjects.size && !this.goneProjects.size)) return;
    const ready = [...this.pendingProjects.values()].filter(({ id, blueprint }) =>
      !this.dirty.has(`project:${id}`) && (id !== `legacy:${blueprint}` || !this.dirty.has(draftKey(blueprint))),
    );
    const gone = [...this.goneProjects];
    if (!ready.length && !gone.length) return;
    try {
      // The session may know only some projects if an earlier index read failed.
      const { list, rest } = projectsToChange(await this.kv.get(PROJECTS));
      const ids = new Set([...gone, ...ready.map(({ id }) => id)]);
      const next = [...rest, ...list.filter(({ id }) => !ids.has(id)), ...ready];
      await this.kv.set(PROJECTS, next);
      this.memory.set(PROJECTS, next);
      for (const { id } of ready) this.pendingProjects.delete(id);
      for (const id of gone) this.goneProjects.delete(id);
      this.readFailed = false;
    } catch (e) {
      this.lastError = errorMessage(e);
    }
  }

  /** A deleted app as it was: when it was made and last changed, and what was still being made of it, with it. */
  putBack(d: Draft & { projectId: string }, had: Removed): Promise<void> {
    return this.enqueue(async () => {
      await this.saveDraft(d, had);
      const key = unfinishedKey(d.projectId);
      if (!had.unfinished) return;
      if (!this.kv) this.memory.set(key, had.unfinished);
      else try { await this.kv.set(key, had.unfinished); } catch { /* the app is back; only going on from there is lost */ }
    });
  }

  private async saveDraft(d: Draft, back?: Removed): Promise<void> {
    const id = d.projectId ?? `legacy:${d.blueprint}`;
    const projectKey = `project:${id}`;
    const legacyKey = d.projectId ? null : draftKey(d.blueprint);
    // The project list is rewritten only when this entry changed (its name or blueprint) or its time is over a minute old, so
    // typing in a file is one write per save instead of four. The cost: `updatedAt` (the list's order) is up to a minute coarse.
    const now = Date.now();
    const known = this.knownProject(id);
    const mark = d.app ? markOf(d) : undefined;
    const ask = (!d.app && !d.visual && d.wanted && askTitle(d.wanted)) || undefined;
    if (back?.row) {
      this.pendingProjects.set(id, back.row);
      this.goneProjects.delete(id);
    } else if (!known || !sameMark(known.mark, mark) || known.name !== d.name || known.blueprint !== d.blueprint || known.copyOf !== d.copyOf || known.ask !== ask || now - known.updatedAt >= PROJECT_TOUCH_MS) {
      this.rememberProject({ id, name: d.name, blueprint: d.blueprint, updatedAt: now, ...(d.copyOf ? { copyOf: d.copyOf } : {}), ...(mark ? { mark } : {}), ...(ask ? { ask } : {}) });
    }

    let payloadOk = true;
    const kept = packDraft(d);
    if (legacyKey) payloadOk = (await this.writeKey(legacyKey, kept)) && payloadOk;
    payloadOk = (await this.writeKey(projectKey, kept)) && payloadOk;

    if (!payloadOk) {
      this.stageDirty(CURRENT, projectKey);
      this.notify();
      return;
    }

    await this.flushDirtyPayloads();
    await this.commitProjects();
    if (back && !back.current) { this.notify(); return; }
    // CURRENT is in memory only once this Store wrote it; not dirty means the write landed.
    if (this.memory.get(CURRENT) !== projectKey || this.dirty.has(CURRENT)) await this.writeKey(CURRENT, projectKey);
    this.notify();
  }

  /** The entry this Store last saw for a project: one waiting to be committed, else the list as last read or written. */
  private knownProject(id: string): ProjectInfo | undefined {
    if (this.goneProjects.has(id)) return undefined;
    return this.pendingProjects.get(id) ?? parseProjects(this.memory.get(PROJECTS)).find((entry) => entry.id === id);
  }
  async projects(): Promise<ProjectInfo[]> {
    await this.saves;
    return this.readProjects();
  }
  /** A new project. With `projectId`, the one kept under that id starts again from nothing (an agent's draft being built). */
  async create(name: string, bp = DEFAULT_BLUEPRINT, projectId: string = uniqueId()): Promise<Draft> {
    const draft = newProject(name, bp, projectId);
    await this.save(draft);
    return draft;
  }
  async project(id: string): Promise<Draft> {
    await this.saves;
    const raw = await this.readRaw(`project:${id}`);
    if (!raw) throw new Error("This project could not be found.");
    if (awayIds(await this.readRaw(AWAY_KEY)).includes(id) && !(await this.readProjects()).some((p) => p.id === id)) throw new Error(AWAY_WORDS);
    const kept = reviveKept(raw);
    if (!kept) throw cannotRead("This app");
    return kept;
  }
  /**
   * The project as kept, when another Builder view changed it after this one last read or saved it (`mine`); null when it did not.
   * Two views can hold one app, and saving an old copy would take back what the other did.
   */
  async newerThan(mine: Draft): Promise<Draft | null> {
    if (!mine.projectId || !this.kv) return null;
    await this.saves;
    const key = `project:${mine.projectId}`;
    if (this.dirty.has(key)) return null;
    const raw = await this.readRaw(key);
    if (!raw || this.readFailed) return null;
    const kept = reviveKept(raw);
    if (!kept) return null;
    return sameDraft(kept, mine) ? null : kept;
  }
  /** The app this Mini knows as `appId`: its project, or null when Builder does not keep it here. */
  async projectOf(appId: string): Promise<string | null> {
    for (const { id } of [...(await this.projects())].sort((a, b) => b.updatedAt - a.updatedAt)) {
      const raw = await this.readRaw(`project:${id}`);
      if (raw && typeof raw === "object" && (raw as { id?: unknown }).id === appId) return id;
    }
    return null;
  }
  /** The change an agent left for an app, once: read and taken away. */
  async takeChange(id: string): Promise<string | null> {
    if (!this.kv) return null;
    try {
      const raw = await this.kv.get(changeKey(id));
      const text = raw && typeof raw === "object" ? (raw as { text?: unknown }).text : undefined;
      if (typeof text !== "string" || !text.trim()) return null;
      await this.kv.set(changeKey(id), null);
      return text;
    } catch { return null; }
  }
  /** What was left of a turn that was cut off, as storage has it (`readKept` reads it). */
  async unfinished(id: string): Promise<unknown> {
    const key = unfinishedKey(id);
    if (!this.kv) return this.memory.get(key);
    try { return await this.kv.get(key); } catch { return undefined; }
  }
  /** Keeps it, or lets it go. A failure is not told: the app itself is safe, and only going on from there would be lost. */
  keepUnfinished(id: string, value: object | null): Promise<void> {
    return this.enqueue(async () => {
      const key = unfinishedKey(id);
      if (!this.kv) { if (value) this.memory.set(key, value); else this.memory.delete(key); return; }
      try { await this.kv.set(key, value); } catch { /* as above */ }
    });
  }
  /** Give a kept project a new name, in its payload and in the list. Which project Builder opens on does not change. */
  rename(id: string, name: string): Promise<void> {
    return this.enqueue(async () => {
      const key = `project:${id}`;
      const raw = await this.readRaw(key);
      if (!raw || typeof raw !== "object") throw new Error("This app could not be found.");
      const next: Record<string, unknown> = { ...(raw as Record<string, unknown>), name };
      await this.writeKey(key, next);
      const known = (await this.readProjects()).find((p) => p.id === id);
      const blueprint = known?.blueprint ?? (typeof next.blueprint === "string" ? next.blueprint : DEFAULT_BLUEPRINT);
      const copyOf = known?.copyOf ?? (typeof next.copyOf === "string" && next.copyOf ? next.copyOf : undefined);
      this.rememberProject({ id, name, blueprint, updatedAt: known?.updatedAt ?? Date.now(), ...(copyOf ? { copyOf } : {}), ...(known?.mark ? { mark: known.mark } : {}), ...(known?.ask ? { ask: known.ask } : {}) });
      await this.commitProjects();
      this.notify();
    });
  }
  /** Note the icons of apps kept before the list had them. Nothing else about an app changes, its place in the list included. */
  noteMarks(marks: Readonly<Record<string, AppMark>>): Promise<void> {
    return this.enqueue(async () => {
      const lacking = (await this.readProjects()).filter((p) => !p.mark && marks[p.id]);
      if (!lacking.length) return;
      for (const p of lacking) this.rememberProject({ ...p, mark: marks[p.id] });
      await this.commitProjects();
      this.notify();
    });
  }

  /**
   * Delete a kept project: its payload (and an old blueprint draft it came from) and its row in the list. When Builder would open
   * on it next time, it opens on the first blueprint instead. Answers with what was kept beside it.
   */
  remove(id: string): Promise<Removed> {
    return this.enqueue(async () => {
      const key = `project:${id}`, had: Removed = {};
      const row = (await this.readProjects()).find((p) => p.id === id);
      if (row) had.row = row;
      this.pendingProjects.delete(id);
      await this.writeKey(key, null);
      // Written only where there is something, so a delete stays the few writes it is.
      if (this.kv) { try { had.unfinished = (await this.kv.get(unfinishedKey(id))) ?? undefined; if (had.unfinished) await this.kv.set(unfinishedKey(id), null); } catch { /* it is found by its app alone, which is gone */ } } else { had.unfinished = this.memory.get(unfinishedKey(id)); this.memory.delete(unfinishedKey(id)); }
      if (id.startsWith("legacy:")) await this.writeKey(draftKey(id.slice("legacy:".length)), null);
      if (this.kv) {
        this.goneProjects.add(id);
        await this.commitProjects();
      } else this.memory.set(PROJECTS, parseProjects(this.memory.get(PROJECTS)).filter((p) => p.id !== id));
      if ((await this.readRaw(CURRENT)) === key) { had.current = true; await this.writeKey(CURRENT, DEFAULT_BLUEPRINT); }
      this.notify();
      return had;
    });
  }

  discard(bp: string): Promise<Draft> {
    return this.enqueue(() => this.discardDraft(bp));
  }
  private async discardDraft(bp: string): Promise<Draft> {
    const fresh = draftOf(bp);
    const legacyId = `legacy:${bp}`;
    const projectKey = `project:${legacyId}`;
    const draftOk = await this.writeKey(draftKey(bp), fresh);
    let projectOk = true;
    if (await this.readRaw(projectKey)) {
      projectOk = await this.writeKey(projectKey, fresh);
      const projects = await this.readProjects();
      if (projects.some((p) => p.id === legacyId)) {
        this.rememberProject({ id: legacyId, name: fresh.name, blueprint: fresh.blueprint, updatedAt: Date.now() });
      }
    }
    if (draftOk && projectOk) {
      await this.writeWaiting();
    }
    this.notify();
    return fresh;
  }
}

/** A bounded edit history. New edits discard the redo branch. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];
  constructor(
    private current: T,
    private limit = 100,
  ) {}
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
  push(next: T): T {
    this.past.push(this.current);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    return (this.current = next);
  }
  /** What was found out about the thing as it is: no step of its own. */
  note(next: T): T {
    return (this.current = next);
  }
  undo(): T {
    if (this.canUndo) {
      this.future.push(this.current);
      this.current = this.past.pop()!;
    }
    return this.current;
  }
  redo(): T {
    if (this.canRedo) {
      this.past.push(this.current);
      this.current = this.future.pop()!;
    }
    return this.current;
  }
  reset(next: T) {
    this.past = [];
    this.future = [];
    this.current = next;
  }
}

/** The project list with a row for this app, for one kept outside the studio. What a row it had already says of when it was made stays. */
export function withRow(raw: unknown, d: Draft & { projectId: string }, now: number): ProjectInfo[] {
  const { list, rest } = projectsToChange(raw), known = list.find((entry) => entry.id === d.projectId);
  const createdAt = known ? known.createdAt : now;
  return [...rest, ...list.filter((entry) => entry !== known), {
    id: d.projectId, name: d.name, blueprint: d.blueprint, updatedAt: now, ...(createdAt ? { createdAt } : {}), ...(d.copyOf ? { copyOf: d.copyOf } : {}), ...(d.app ? { mark: markOf(d) } : {}),
  }];
}

/** The list without an app, and the row it had. */
export function withoutRow(raw: unknown, id: string): { list: ProjectInfo[]; row: ProjectInfo | undefined } {
  const { list, rest } = projectsToChange(raw);
  return { list: [...rest, ...list.filter((p) => p.id !== id)], row: list.find((p) => p.id === id) };
}

/**
 * Keep a draft made outside the studio (the `builder.draft.create.v1` action, which runs headless) the way `Store.save` keeps one:
 * its payload first, then its row in the project list, then the pointer Builder opens on, so the draft is the one on screen the
 * next time Builder opens. The list is read just before it is written, as an open Builder does on its own next save, so neither
 * side drops the other's row.
 */
export async function addDraft(kv: KvLike, d: Draft & { projectId: string }, now = Date.now()): Promise<void> {
  const key = `project:${d.projectId}`;
  projectsToChange(await kv.get(PROJECTS)); // no room for its row: nothing is written
  await kv.set(key, packDraft(d));
  const { list, rest } = projectsToChange(await kv.get(PROJECTS));
  await kv.set(PROJECTS, [...rest, ...list.filter((entry) => entry.id !== d.projectId), { id: d.projectId, name: d.name, blueprint: d.blueprint, updatedAt: now }]);
  await kv.set(CURRENT, key);
}
