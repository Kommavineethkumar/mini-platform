// Named projects in storage.kv, with migration from blueprint drafts and an in-memory fallback.
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { revive } from "./edit";
import { uniqueId } from "./visual";
import type { Draft } from "./types";

export interface KvLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface ProjectInfo {
  id: string;
  name: string;
  blueprint: string;
  updatedAt: number;
}
const PROJECTS = "builder:projects:v2";
const CURRENT = "builder:current";
const draftKey = (bp: string) => `builder:draft:${bp}`;

export class Store {
  private saves: Promise<void> = Promise.resolve();
  private memory = new Map<string, unknown>();
  /** False once storage has refused: later writes stay in memory and the UI can say drafts are not kept. */
  durable: boolean;
  constructor(private kv: KvLike | null) {
    this.durable = !!kv;
  }

  private async read(key: string): Promise<unknown> {
    if (this.kv) {
      try {
        return await this.kv.get(key);
      } catch {
        this.durable = false;
      }
    }
    return this.memory.get(key);
  }
  private async write(key: string, value: unknown): Promise<void> {
    this.memory.set(key, value);
    if (this.kv && this.durable) {
      try {
        await this.kv.set(key, value);
      } catch {
        this.durable = false;
      }
    }
  }

  /** The blueprint the person was on, and its draft; the first blueprint when there is nothing yet. */
  async open(): Promise<Draft> {
    const current = await this.read(CURRENT);
    const bp = typeof current === "string" ? current : DEFAULT_BLUEPRINT;
    if (bp.startsWith("project:")) {
      const raw = await this.read(bp);
      if (raw) return revive(raw, DEFAULT_BLUEPRINT);
    }
    return this.load(bp);
  }
  async load(bp: string): Promise<Draft> {
    const raw = await this.read(draftKey(bp));
    return raw ? revive(raw, bp) : draftOf(bp);
  }
  save(d: Draft): Promise<void> {
    const write = this.saves.then(() => this.saveDraft(d));
    this.saves = write.catch(() => {});
    return write;
  }
  private async saveDraft(d: Draft): Promise<void> {
    if (!d.projectId) await this.write(draftKey(d.blueprint), d);
    const id = d.projectId ?? `legacy:${d.blueprint}`;
    const projects = await this.projects();
    await this.write(`project:${id}`, d);
    await this.write(PROJECTS, [
      ...projects.filter((p) => p.id !== id),
      { id, name: d.name, blueprint: d.blueprint, updatedAt: Date.now() },
    ]);
    await this.write(CURRENT, `project:${id}`);
  }
  async projects(): Promise<ProjectInfo[]> {
    const raw = await this.read(PROJECTS);
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (p): p is ProjectInfo =>
        !!p &&
        typeof p.id === "string" &&
        typeof p.name === "string" &&
        typeof p.blueprint === "string" &&
        typeof p.updatedAt === "number",
    );
  }
  async create(name: string, bp = DEFAULT_BLUEPRINT): Promise<Draft> {
    const projectId = uniqueId();
    const draft = {
      ...draftOf(bp),
      projectId,
      id: `com.acme.project${projectId.replace(/[^a-z0-9]/gi, "").toLowerCase()}`,
      name,
    };
    await this.save(draft);
    return draft;
  }
  async project(id: string): Promise<Draft> {
    const raw = await this.read(`project:${id}`);
    if (!raw) throw new Error("This project could not be found.");
    return revive(raw, DEFAULT_BLUEPRINT);
  }
  async discard(bp: string): Promise<Draft> {
    this.memory.delete(draftKey(bp));
    const fresh = draftOf(bp);
    await this.write(draftKey(bp), fresh);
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
