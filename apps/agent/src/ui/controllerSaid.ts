// Search over everything said in the chats, for the page of it (said/SaidSearch.tsx): reads the chats a few at a time, the ones the
// index names first, keeps what they say while the page is open, and opens a chat at the message found. docs/design/agent-search.md
import { readRecent, saidIn, withRecent, type SaidChat } from "../core/saidSearch";
import type { AgentStore } from "../core/store";
import type { ConversationSummary } from "../core/types";
import type { UiState } from "./uiState";

/** The searches a person made last (this app's storage for the person). */
export const SAID_RECENT_KEY = "ui:saidRecent";
/** Chats read at once, and what is kept in characters after the page closed. */
const AT_ONCE = 8, KEEP_CHARS = 8_000_000;

export interface SaidHost {
  readonly store: Pick<AgentStore, "chatsWithRuns" | "chatsHolding">;
  readonly kv: { get<T>(key: string): Promise<T | null | undefined>; set(key: string, value: unknown): Promise<unknown> };
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  open(id: string): Promise<boolean>;
}

export class SaidActions {
  /** What each chat says, as last read. */
  readonly said = new Map<string, SaidChat>();
  private count = 0;

  constructor(private readonly host: SaidHost) {}

  /** Open the page, with something to look for or without. */
  show(query = ""): void { this.host.set({ saidSearch: { n: ++this.count, query } }); }

  private fresh(c: ConversationSummary): boolean { return this.said.get(c.id)?.at === c.updatedAt; }

  /**
   * Read the chats that are not known yet. `words`: the ones that likely hold them come first. `on` hears of every few, with how
   * many are done. Resolves to the chats that could not be read. Stops when `alive` says no.
   */
  async read(chats: readonly ConversationSummary[], words: readonly string[], on: (done: number, total: number) => void, alive: () => boolean): Promise<string[]> {
    let left = chats.filter((c) => !this.fresh(c));
    const total = chats.length, failed: string[] = [];
    on(total - left.length, total);
    if (!left.length) return failed;
    if (words.length && left.length > AT_ONCE) {
      const likely = await this.host.store.chatsHolding(words).catch(() => undefined);
      if (likely) left = [...left.filter((c) => likely.has(c.id)), ...left.filter((c) => !likely.has(c.id))];
    }
    for (let at = 0; at < left.length && alive(); at += AT_ONCE) {
      const batch = left.slice(at, at + AT_ONCE);
      try {
        const read = await this.host.store.chatsWithRuns(batch.map((c) => c.id));
        // The summary's time, not the record's: that is what is compared with next time.
        for (const c of batch) { const r = read.get(c.id); this.said.set(c.id, { ...(r ? saidIn(r.conv, r.runs) : { id: c.id, lines: [] }), at: c.updatedAt }); }
      } catch { failed.push(...batch.map((c) => c.id)); }
      if (alive()) on(total - left.length + Math.min(left.length, at + batch.length), total);
    }
    return failed;
  }

  /** The page closed: what was read stays for the next time while it is small. */
  rest(): void {
    let size = 0;
    for (const c of this.said.values()) for (const l of c.lines) size += l.low.length;
    if (size > KEEP_CHARS) this.said.clear();
  }

  /** Open the chat at a message. `find`: what its find bar then looks for. */
  async openAt(chat: string, item: string | undefined, find: string): Promise<void> {
    if (!this.host.getState().convs.some((x) => x.id === chat)) throw new Error("That chat is no longer here.");
    if (this.host.getState().conv?.id !== chat && !(await this.host.open(chat))) return;
    if (item) this.host.set({ keptOpen: { chat, item, ...(find ? { find } : {}) } });
  }

  async recent(): Promise<string[]> { return readRecent(await this.host.kv.get<unknown>(SAID_RECENT_KEY).catch(() => undefined)); }
  /** Keep a search that led somewhere. Not worth a word when it can't be written. */
  async remember(query: string): Promise<void> { await this.host.kv.set(SAID_RECENT_KEY, withRecent(await this.recent(), query)).catch(() => undefined); }
  async forget(): Promise<void> { await this.host.kv.set(SAID_RECENT_KEY, []); }
}
