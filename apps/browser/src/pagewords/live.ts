// Change the words on your page (Labs, `labsPageWords`): the live half. The person presses words on a page served from this computer and
// types others (page/words.js); each change is handed to the Editor's worker (`editor.words.change.v1`), which finds the one place in the
// workspace's files that has them and writes there. When it is not sure, or no file has them, nothing is written and the page shows its
// own words again. No model is asked. Private tabs, agents' tabs and pages from anywhere else are refused before anything is read.
import { quietToast } from "../live";
import { invokeWaiting } from "../markup/files";
import { evalIn } from "../pages";
import { mayOpenPartCode } from "../partcode/door";
import { openPartCode, partOf } from "../partcode/live";
import { asData, bodyOf } from "../partcode/page/raw";
import { tabs } from "../state";
import { pageWordsOn } from "./door";
import source from "./page/words.js?raw";

const POLL_MS = 200;
export const CHANGE = "editor.words.change.v1";
export const wordsScript = (ask: Record<string, unknown>): string => `${bodyOf(source)}(${asData(ask)})`;

export interface Change { n: number; was: string; now: string; x: number; y: number }
interface Told { on: boolean; editing: boolean; changes: Change[]; /** Changes whose button was pressed. */ acts: number[] }
const words = (v: unknown): string => (typeof v === "string" ? v.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 2000) : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** What the page answered, checked: a page can patch anything the script uses. */
function toldBy(v: unknown): Told | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || typeof o.on !== "boolean") return null;
  const changes = (Array.isArray(o.changes) ? o.changes : []).slice(0, 20).flatMap((x): Change[] => {
    const c = x as Record<string, unknown> | null, was = words(c?.was), now = words(c?.now);
    return was && now && was !== now ? [{ n: num(c?.n), was, now, x: num(c?.x), y: num(c?.y) }] : [];
  });
  return { on: o.on, editing: o.editing === true, changes, acts: (Array.isArray(o.acts) ? o.acts : []).slice(0, 20).map(num) };
}

export interface WordsDeps {
  evalIn(tabId: string, script: string): Promise<unknown>;
  invoke(action: string, input: unknown): Promise<unknown>;
  toast(text: string, action?: { label: string; run(): void }): void;
  part: typeof partOf;
  showCode(tabId: string, at: { x: number; y: number }): void;
  sleep(ms: number): Promise<void>;
  accent(): string;
}
const defaults: WordsDeps = {
  evalIn: (tabId, script) => evalIn<unknown>(tabId, script),
  invoke: invokeWaiting,
  toast: (text, action) => { quietToast(text, action, action ? 8000 : undefined); },
  part: partOf,
  showCode: (tabId, at) => { void openPartCode(tabId, at); },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  accent: () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
};

const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
const nameOf = (path: string): string => path.split("/").at(-1) ?? path;
/** Why it was not written, after "Not changed." */
function why(e: unknown): string {
  const { code, message = "" } = (e ?? {}) as { code?: string; message?: string };
  if (code === "not_found" && /installed app|no action/i.test(message)) return "Turn on the Editor to change your code from the page.";
  if (code === "conflict") return "That file was written meanwhile. Try once more.";
  if (code === "denied_by_rule") return "One of your rules blocks it. You can change it in Settings, under Trust.";
  if (code === "request_denied") return "You said no to it.";
  return "The Editor could not write the file.";
}

export async function changeWords(tabId: string, at?: { x: number; y: number }, deps: Partial<WordsDeps> = {}): Promise<void> {
  const d = { ...defaults, ...deps }, tab = tabOf(tabId);
  if (!pageWordsOn.peek() || !tab || !mayOpenPartCode(tab)) return;
  const may = () => pageWordsOn.peek() && mayOpenPartCode(tabOf(tabId));
  const ask = async (o: Record<string, unknown>) => toldBy(await d.evalIn(tabId, wordsScript(o)).catch(() => null));
  let told = await ask({ do: "start", color: d.accent(), ...(at ?? {}) });
  // On already: the one that is listening goes on with it.
  if (told && going.has(tabId)) return;
  if (!told) { d.toast("This page can't be changed here."); return; }
  // One after the other: a second change may be in the same file.
  let line: Promise<void> = Promise.resolve();
  const page: Page = { ask, acts: new Map() };
  going.add(tabId);
  while (told) {
    for (const c of told.changes) line = line.then(() => keep(tabId, c, d, page));
    for (const n of told.acts) { page.acts.get(n)?.(); page.acts.delete(n); }
    // Over, and nothing is being written that the page would still say.
    if (!told.on && !told.changes.length) { await line; told = await ask({ do: "take" }); if (!told?.on) break; }
    await d.sleep(POLL_MS);
    if (!may()) { await ask({ do: "stop" }); break; }
    told = await ask({ do: "take" });
  }
  going.delete(tabId);
  await line;
}
/** Tabs in which it is on. */
const going = new Set<string>();

interface Page { ask(o: Record<string, unknown>): Promise<Told | null>; acts: Map<number, () => void> }
async function keep(tabId: string, c: Change, d: WordsDeps, page: Page): Promise<void> {
  const where = { x: c.x, y: c.y }, file = (await d.part(tabId, where, d).catch(() => null))?.file;
  const back = () => page.ask({ do: "undo", n: c.n });
  /** Where the person looks: on the page. When that went on, as any message of the Browser. */
  const say = async (text: string, act?: { label: string; run(): void }) => {
    if (act) page.acts.set(c.n, act.run);
    if (!(await page.ask({ do: "say", n: c.n, text, ...(act ? { act: act.label } : {}) }))) d.toast(text, act);
  };
  try {
    const r = (await d.invoke(CHANGE, { was: c.was, now: c.now, ...(file ? { file: file.path, ...(file.line ? { line: file.line } : {}) } : {}) })) as { state?: unknown; path?: unknown; line?: unknown; count?: unknown } | null;
    if (r?.state === "changed" && typeof r.path === "string") {
      const { path, line } = r;
      await say(`Changed in ${nameOf(path)}`, { label: "Undo", run: () => { void undo(c, path, num(line), d, back, say); } });
      return;
    }
    await back();
    const show = { label: "Show the code", run: () => d.showCode(tabId, where) };
    if (r?.state === "several") await say(`Not changed: your code has these words in ${num(r.count)} places`, show);
    else await say("Not changed: your code doesn't have these words as they are", show);
  } catch (e) {
    await back();
    await say(`Not changed. ${why(e)}`);
  }
}

async function undo(c: Change, path: string, line: number, d: WordsDeps, back: () => Promise<unknown>, say: (text: string) => Promise<void>): Promise<void> {
  try {
    const r = (await d.invoke(CHANGE, { was: c.now, now: c.was, file: path, line, exact: true })) as { state?: unknown } | null;
    if (r?.state !== "changed") { await say(`${nameOf(path)} was changed since, and stays as it is`); return; }
    await back();
    await say("Put back as it was");
  } catch (e) { await say(why(e)); }
}
