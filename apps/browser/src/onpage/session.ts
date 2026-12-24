// Changing a page a person is building, where they see it (Labs, ../pagewords and ../pagelook): the live half both share. A script stays
// in the page while the person changes things there; what they changed is taken from it, handed to the Editor's worker one at a time, and
// what became of it is said on the page, with Undo. When it could not be written the page is put back as it was. No model is asked.
// Private tabs, agents' tabs and pages from anywhere else are refused before anything is read.
import { quietToast } from "../live";
import { invokeWaiting } from "../markup/files";
import { evalIn } from "../pages";
import { mayOpenPartCode } from "../partcode/door";
import { openPartCode, partOf } from "../partcode/live";
import { asData, bodyOf } from "../partcode/page/raw";
import { tabs } from "../state";
import stageSource from "./stage.js?raw";

const POLL_MS = 200;
export interface Change { /** Its number on the page. */ n: number; /** Where the part stands, in page px. */ x: number; y: number }
export type Written = { path: string; /** False: the file was changed since, and stays. */ undo(): Promise<boolean> } | { not: string };
export interface Kind<C extends Change> {
  on(): boolean;
  /** The page's script, as text. */
  source: string;
  /** One change as the page gave it, checked: a page can patch anything its script uses. */
  read(raw: Record<string, unknown>): Omit<C, keyof Change> | null;
  write(change: C, d: OnPageDeps, tabId: string): Promise<Written>;
}
export interface OnPageDeps {
  evalIn(tabId: string, script: string): Promise<unknown>;
  invoke(action: string, input: unknown): Promise<unknown>;
  toast(text: string, action?: { label: string; run(): void }): void;
  part: typeof partOf;
  showCode(tabId: string, at: { x: number; y: number }): void;
  sleep(ms: number): Promise<void>;
  accent(): string;
}
const defaults: OnPageDeps = {
  evalIn: (tabId, script) => evalIn<unknown>(tabId, script),
  invoke: invokeWaiting,
  toast: (text, action) => { quietToast(text, action, action ? 8000 : undefined); },
  part: partOf,
  showCode: (tabId, at) => { void openPartCode(tabId, at); },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  accent: () => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim(),
};

export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
export const pageScript = (source: string, ask: Record<string, unknown>): string => `${bodyOf(source)}(${asData(ask)}, ${ask.do === "start" ? bodyOf(stageSource) : "null"})`;
interface Told<C> { on: boolean; changes: C[]; /** Changes whose button was pressed. */ acts: number[] }

const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);
/** Why it was not written, after "Not changed." */
function why(e: unknown): string {
  const { code, message = "" } = (e ?? {}) as { code?: string; message?: string };
  if (code === "not_found" && /installed app|no action/i.test(message)) return "Turn on the Editor to change your code from the page.";
  if (code === "conflict") return "That file was written meanwhile. Try once more.";
  if (code === "denied_by_rule") return "One of your rules blocks it. You can change it in Settings, under Trust.";
  if (code === "request_denied") return "You said no to it.";
  return "The Editor could not write the file.";
}

/** Tabs in which one is on. */
const going = new Map<string, Kind<never>>();

export async function changeOnPage<C extends Change>(kind: Kind<C>, tabId: string, at?: { x: number; y: number }, deps: Partial<OnPageDeps> = {}): Promise<void> {
  const d = { ...defaults, ...deps }, may = () => kind.on() && mayOpenPartCode(tabOf(tabId));
  if (!may()) return;
  const eval_ = (k: { source: string }, o: Record<string, unknown>) => d.evalIn(tabId, pageScript(k.source, o)).catch(() => null);
  const ask = async (o: Record<string, unknown>): Promise<Told<C> | null> => {
    const r = (await eval_(kind, o)) as Record<string, unknown> | null;
    if (!r || typeof r !== "object" || typeof r.on !== "boolean") return null;
    const list = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, 20) : []);
    return { on: r.on, acts: list(r.acts).map(num), changes: list(r.changes).flatMap((x) => {
      const c = x as Record<string, unknown> | null, own = c && kind.read(c);
      return own ? [{ ...own, n: num(c.n), x: num(c.x), y: num(c.y) } as C] : [];
    }) };
  };
  // One of them at a time: the other's last change is still taken by whoever listens to it.
  const other = going.get(tabId);
  if (other && other.source !== kind.source) await eval_(other, { do: "stop", keep: true });
  let told = await ask({ do: "start", color: d.accent(), ...(at ?? {}) });
  // On already: the one that is listening goes on with it.
  if (told && other?.source === kind.source) return;
  if (!told) { d.toast("This page can't be changed here."); return; }
  going.set(tabId, kind as unknown as Kind<never>);
  const acts = new Map<number, () => void>();
  // One after the other: a second change may be in the same file.
  let line: Promise<void> = Promise.resolve();
  while (told) {
    for (const c of told.changes) line = line.then(() => keep(c, acts));
    for (const n of told.acts) { acts.get(n)?.(); acts.delete(n); }
    // Over, and nothing is being written that the page would still say.
    if (!told.on && !told.changes.length) { await line; told = await ask({ do: "take" }); if (!told?.on) break; }
    await d.sleep(POLL_MS);
    if (!may()) { await ask({ do: "stop" }); break; }
    told = await ask({ do: "take" });
  }
  if (going.get(tabId)?.source === kind.source) going.delete(tabId);
  await line;

  async function keep(c: C, acts: Map<number, () => void>): Promise<void> {
    const back = () => ask({ do: "undo", n: c.n });
    /** Where the person looks: on the page. When that went on, as any message of the Browser. */
    const say = async (text: string, act?: { label: string; run(): void }) => {
      if (act) acts.set(c.n, act.run);
      if (!(await ask({ do: "say", n: c.n, text, ...(act ? { act: act.label } : {}) }))) d.toast(text, act);
    };
    try {
      const r = await kind.write(c, d, tabId);
      if ("not" in r) { await back(); await say(`Not changed: ${r.not}`, { label: "Show the code", run: () => d.showCode(tabId, { x: c.x, y: c.y }) }); return; }
      const name = r.path.split("/").at(-1) ?? r.path;
      const undo = async () => {
        try {
          if (!(await r.undo())) { await say(`${name} was changed since, and stays as it is`); return; }
          await back();
          await say("Put back as it was");
        } catch (e) { await say(why(e)); }
      };
      await say(`Changed in ${name}`, { label: "Undo", run: () => { void undo(); } });
    } catch (e) {
      await back();
      await say(`Not changed. ${why(e)}`);
    }
  }
}
