// Change the words on your page (Labs, `labsEditWords`): the person presses words and types others (page/words.js), and the Editor's worker
// (`editor.words.change.v1`) finds the one place in the workspace's files that has them and writes there. When it is not sure, or no file
// has them, nothing is written. ../onpage/session is the half it shares with ../pagelook.
import { type Change, changeOnPage, type Kind, num, type OnPageDeps, pageScript } from "../onpage/session";
import { pageWordsOn } from "./door";
import source from "./page/words.js?raw";

export const CHANGE = "editor.words.change.v1";
export const wordsScript = (ask: Record<string, unknown>): string => pageScript(source, ask);
interface WordsChange extends Change { was: string; now: string }
const words = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 2000) : "");

const kind: Kind<WordsChange> = {
  on: () => pageWordsOn.peek(), source,
  read: (c) => { const was = words(c.was), now = words(c.now); return was && now && was !== now ? { was, now } : null; },
  async write(c, d, tabId) {
    // The build says which file draws it, and that is the place when the words stand in several.
    const file = (await d.part(tabId, c, d).catch(() => null))?.file;
    const r = (await d.invoke(CHANGE, { was: c.was, now: c.now, ...(file ? { file: file.path, ...(file.line ? { line: file.line } : {}) } : {}) })) as { state?: unknown; path?: unknown; line?: unknown; count?: unknown } | null;
    if (r?.state !== "changed" || typeof r.path !== "string") return { not: r?.state === "several" ? `your code has these words in ${num(r.count)} places` : "your code doesn't have these words as they are" };
    const { path } = r, line = num(r.line);
    return { path, undo: async () => ((await d.invoke(CHANGE, { was: c.now, now: c.was, file: path, line, exact: true })) as { state?: unknown } | null)?.state === "changed" };
  },
};
export const changeWords = (tabId: string, at?: { x: number; y: number }, deps?: Partial<OnPageDeps>): Promise<void> => changeOnPage(kind, tabId, at, deps);
