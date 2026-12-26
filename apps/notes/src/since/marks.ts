// Where "last read" is kept: Notes' own storage on this device, one key per shared note, for one person in one team space.
// Nothing here is sent anywhere. Writes wait a moment, so a note being typed in is not stored at every save.
import type { Kv } from "@mini/sdk";
import { markOf, overKept, readMark, sameText, type ReadMark, type SharedRow } from "./model";

type MarksKv = Pick<Kv, "get" | "list" | "set" | "delete" | "getPrefix">;

const WRITE_MS = 1000;
const NAMES_KEPT = 100;
const part = encodeURIComponent;

export const marksPrefix = (scopeKey: string, self: string): string => `read:${part(scopeKey)}:${part(self)}:`;
const namesKey = (scopeKey: string, self: string): string => `readnames:${part(scopeKey)}:${part(self)}`;

export function createReadMarks({ kv, scopeKey, self, workspace, now = Date.now }: {
  kv: MarksKv; scopeKey: string; self: string; workspace: string | undefined; now?: () => number;
}) {
  const prefix = marksPrefix(scopeKey, self);
  const marks = new Map<string, ReadMark>();
  /** Teammates' names as the room said them: the room's entries only keep an id, and who wrote may not be here now. */
  const names = new Map<string, string>();
  const unwritten = new Set<string>();
  let namesUnwritten = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const flush = async (): Promise<void> => {
    clearTimeout(timer); timer = undefined;
    const { drop, bare } = overKept(marks);
    for (const id of drop) { marks.delete(id); unwritten.add(id); }
    for (const id of bare) {
      const { text: _text, ...rest } = marks.get(id) as ReadMark;
      marks.set(id, rest); unwritten.add(id);
    }
    const ids = [...unwritten];
    unwritten.clear();
    const jobs = ids.map((id) => {
      const mark = marks.get(id);
      return mark ? kv.set(prefix + id, mark, workspace) : kv.delete(prefix + id, workspace);
    });
    if (namesUnwritten) { namesUnwritten = false; jobs.push(kv.set(namesKey(scopeKey, self), Object.fromEntries(names), workspace)); }
    // A mark that could not be kept only means the note is said to have changed once more.
    await Promise.allSettled(jobs);
  };
  const soon = () => { timer ??= setTimeout(() => void flush().catch(() => {}), WRITE_MS); };

  return {
    /** Read what is kept, and again when the app comes back: another Notes window may have read more meanwhile. */
    async load(): Promise<void> {
      const rows = kv.getPrefix ? await kv.getPrefix(prefix, 500, workspace)
        : await Promise.all((await kv.list(prefix, workspace)).map(async (key) => ({ key, value: await kv.get(key, workspace) })));
      for (const { key, value } of rows) {
        const id = key.slice(prefix.length), mark = readMark(value), have = marks.get(id);
        if (mark && !unwritten.has(id) && (!have || have.at < mark.at)) marks.set(id, mark);
      }
      const kept = await kv.get<Record<string, unknown>>(namesKey(scopeKey, self), workspace);
      for (const [id, name] of Object.entries(kept ?? {})) if (typeof name === "string" && !names.has(id)) names.set(id, name);
    },
    get: (id: string): ReadMark | undefined => marks.get(id),
    ids: (): string[] => [...marks.keys()],
    /** This version of the note has been read. `opened`: just now, so it is the newest again even when nothing changed. */
    read(id: string, row: SharedRow, opened = false): void {
      const was = marks.get(id);
      if (!opened && was && was.seq === row.seq && sameText(was, row.value.text)) return;
      marks.set(id, markOf(row, now())); unwritten.add(id); soon();
    },
    forget(id: string): void { if (marks.delete(id)) { unwritten.add(id); soon(); } },
    name: (id: string | undefined): string | undefined => (id === undefined ? undefined : names.get(id)),
    called(id: string, name: string): void {
      const said = name.trim().slice(0, 80);
      if (!said || id === self || names.get(id) === said) return;
      names.delete(id); names.set(id, said);
      for (const old of names.keys()) { if (names.size <= NAMES_KEPT) break; names.delete(old); }
      namesUnwritten = true; soon();
    },
    flush,
  };
}
export type ReadMarks = ReturnType<typeof createReadMarks>;
