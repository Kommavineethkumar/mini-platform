// Highlights in answers and pinned messages (core/marks.ts): read once when the Agent opens, changed one at a time on what is stored
// now, each with its way back. Kept on this device beside the chats; nothing here asks a model or leaves the app.
import { addMark, addPin, changeMark, type ChatMarks, dropMark, dropPin, type Mark, type MarkColor, isMark, isPin, MARKS_PREFIX, marksKey, NO_MARKS, noneLeft, type Pin, readMarks, restoreMarks } from "../core/marks";
import { leftOut } from "../core/stored";
import type { Controller } from "./controller";

/** Every chat's highlights and pins, by chat. Absent until they are read. */
export interface MarksState {
  all: Record<string, ChatMarks>;
  read: "reading" | "done" | "failed";
  /** A highlight to go to once its chat is on screen. Counts up, so that the same one can be asked for again. */
  jump?: { chat: string; id: string; n: number };
}
export const NO_MARKS_READ: MarksState = { all: {}, read: "reading" };
const newId = (): string => `mk_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const WHAT = "Your highlights in this chat";

export class MarkActions {
  private work: Promise<unknown> = Promise.resolve();
  private jumps = 0;
  constructor(private readonly c: Controller) {}

  private get s(): MarksState { return this.c.state.marks ?? NO_MARKS_READ; }
  private patch(p: Partial<MarksState>): void { this.c.set({ marks: { ...this.s, ...p } }); }
  of(chat: string): ChatMarks { return this.s.all[chat] ?? NO_MARKS; }

  /** Read them all. A failure is said on the Highlights page, with a way to try again; the ones at hand stay. */
  async load(): Promise<void> {
    const { kv } = this.c.mini;
    if (this.s.read === "failed") this.patch({ read: "reading" });
    try {
      const rows = kv.getPrefix ? await kv.getPrefix<unknown>(MARKS_PREFIX, 2000)
        : await Promise.all((await kv.list(MARKS_PREFIX)).map(async (key) => ({ key, value: await kv.get<unknown>(key) })));
      this.patch({ read: "done", all: Object.fromEntries(rows.map(({ key, value }) => [key.slice(MARKS_PREFIX.length), readMarks(value)] as const).filter(([, m]) => !noneLeft(m))) });
    } catch { this.patch({ read: "failed" }); }
  }

  /** One change at a time, on the record as stored now: another window of the Agent may have changed it. */
  private change(chat: string, how: (now: ChatMarks) => ChatMarks): Promise<void> {
    const work = this.work.catch(() => {}).then(async () => {
      const { kv } = this.c.mini, raw = await kv.get<{ marks?: unknown; pins?: unknown }>(marksKey(chat));
      if (raw !== undefined && raw !== null && typeof raw !== "object") leftOut(raw, () => true, WHAT);
      const odd = { marks: leftOut(raw?.marks, isMark, WHAT), pins: leftOut(raw?.pins, isPin, WHAT) }, next = how(readMarks(raw));
      if (noneLeft(next) && !odd.marks.length && !odd.pins.length) await kv.delete(marksKey(chat));
      else await kv.set(marksKey(chat), { v: 1, marks: [...next.marks, ...odd.marks], pins: [...next.pins, ...odd.pins] });
      const { [chat]: _was, ...others } = this.s.all;
      this.patch({ all: noneLeft(next) ? others : { ...others, [chat]: next } });
    });
    this.work = work;
    return work;
  }

  /** Marks a passage in place of those it lies over. Answers its id. */
  async add(chat: string, m: Omit<Mark, "id" | "at">, instead: readonly string[] = []): Promise<string> {
    const id = newId(), under = this.of(chat).marks.filter((x) => instead.includes(x.id));
    await this.change(chat, (now) => addMark(now, { ...m, id, at: Date.now() }, instead));
    // Taking one out is a press away on the highlight itself; what lay under it is not, so that has its way back here.
    if (under.some((x) => x.note || x.tags?.length) || under.length > 1) this.c.offerUndo("Joined with the highlights under it", () => this.change(chat, (now) => restoreMarks(now, under, id)));
    return id;
  }
  color(chat: string, id: string, color: MarkColor): Promise<void> { return this.change(chat, (now) => changeMark(now, id, { color })); }
  words(chat: string, id: string, note: string, tags: readonly string[]): Promise<void> { return this.change(chat, (now) => changeMark(now, id, { note, tags })); }
  async remove(chat: string, id: string): Promise<void> {
    const was = this.of(chat).marks.find((m) => m.id === id);
    if (!was) return;
    await this.change(chat, (now) => dropMark(now, id));
    this.c.offerUndo("Highlight removed", () => this.change(chat, (now) => restoreMarks(now, [was])));
  }

  async pin(chat: string, p: Omit<Pin, "at">): Promise<void> { await this.change(chat, (now) => addPin(now, { ...p, at: Date.now() })); }
  async unpin(chat: string, item: string): Promise<void> {
    const was = this.of(chat).pins, one = was.find((p) => p.item === item);
    if (!one) return;
    await this.change(chat, (now) => dropPin(now, item));
    // Back in its place among the others.
    this.c.offerUndo("Unpinned", () => this.change(chat, (now) => ({ ...now, pins: [...now.pins.filter((p) => p.item !== item), one].sort((a, b) => a.at - b.at) })));
  }

  /** A deleted chat takes them with it: what was said in it must not outlast it. */
  async forget(chat: string): Promise<void> {
    await this.work.catch(() => {});
    const { [chat]: _gone, ...all } = this.s.all;
    this.patch({ all });
    await this.c.mini.kv.delete(marksKey(chat));
  }

  /** Opens the chat at the highlight: the thread goes to its answer first (`keptOpen`, Chat.tsx), then to the very words. */
  async open(chat: string, id: string): Promise<void> {
    const m = this.of(chat).marks.find((x) => x.id === id);
    if (!m) return;
    await this.c.openKeptAnswer({ chat, item: m.item });
    if (this.c.state.conv?.id === chat) this.patch({ jump: { chat, id, n: ++this.jumps } });
  }
}
