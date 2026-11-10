// Drafts survive a restart: one per blueprint, in storage.kv. Outside Mini (or if storage is refused) the studio still opens and
// keeps the draft in memory, so nothing about "zero config" depends on a permission.
import { DEFAULT_BLUEPRINT, draftOf } from "./blueprints";
import { revive } from "./edit";
import type { Draft } from "./types";

export interface KvLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

const CURRENT = "builder:current";
const draftKey = (bp: string) => `builder:draft:${bp}`;

export class Store {
  private memory = new Map<string, unknown>();
  /** False once storage has refused: later writes stay in memory and the UI can say drafts are not kept. */
  durable: boolean;
  constructor(private kv: KvLike | null) { this.durable = !!kv; }

  private async read(key: string): Promise<unknown> {
    if (this.kv) { try { return await this.kv.get(key); } catch { this.durable = false; } }
    return this.memory.get(key);
  }
  private async write(key: string, value: unknown): Promise<void> {
    this.memory.set(key, value);
    if (this.kv && this.durable) { try { await this.kv.set(key, value); } catch { this.durable = false; } }
  }

  /** The blueprint the person was on, and its draft; the first blueprint when there is nothing yet. */
  async open(): Promise<Draft> {
    const current = await this.read(CURRENT);
    const bp = typeof current === "string" ? current : DEFAULT_BLUEPRINT;
    return this.load(bp);
  }
  async load(bp: string): Promise<Draft> {
    const raw = await this.read(draftKey(bp));
    return raw ? revive(raw, bp) : draftOf(bp);
  }
  async save(d: Draft): Promise<void> {
    await this.write(draftKey(d.blueprint), d);
    await this.write(CURRENT, d.blueprint);
  }
  async discard(bp: string): Promise<Draft> {
    this.memory.delete(draftKey(bp));
    const fresh = draftOf(bp);
    await this.write(draftKey(bp), fresh);
    return fresh;
  }
}
