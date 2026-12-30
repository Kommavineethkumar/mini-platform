// Page checks (Labs, the Browser's own switch `labsPageChecks`, off by default): what is kept and what the panel shows. The rules
// are in core/; recording is record.ts, running is run.ts. Everything stays in the Browser's own storage on this device, per
// workspace as the tabs are: nothing is sent, and no model is asked for anything.
import { computed, signal } from "@preact/signals";
import {
  addRun, CHECK_PREFIX, CHECKS_MAX, checkName, FILE_SAY, FILE_CHARS_MAX, fileName, fromFile, parseCheck, parsePicture, parseRuns, PICTURE_PREFIX, RUNS_PREFIX, toFile,
  type CheckRuns, type PageCheck, type Picture,
} from "./core/store";
import type { Outcome, StepResult } from "./core/replay";
import { parseTask, TASK_PREFIX, type CheckTask } from "./core/task";
import { quietToast } from "../live";
import { mini } from "../mini";
import { saveBlob } from "../saveText";
import { settings, uid } from "../state";

/** The Browser app's own Labs switch (manifest setting `labsPageChecks`, off by default). */
export const pageChecksOn = computed(() => settings.value.labsPageChecks === true);

export const checks = signal<readonly PageCheck[]>([]);
export const runs = signal<Readonly<Record<string, CheckRuns>>>({});
/** The task each check's last failure became, for as long as that failure is not over. */
export const tasks = signal<Readonly<Record<string, CheckTask>>>({});
/** "loading" until the first read; "unavailable" when it failed. */
export const loaded = signal<"loading" | "ready" | "unavailable">("loading");

/** What the panel at the bottom of the page shows, or nothing. A recording's review and a run come to the front by themselves. */
export type Panel = { view: "list" } | { view: "check"; id: string } | { view: "draft" } | { view: "choose" } | { view: "run" };
export const panel = signal<Panel | null>(null);
export const openChecks = (): void => { panel.value = { view: "list" }; void loadChecks(); };

export const workspace = (): string | undefined => mini.context?.workspace;
const byAge = (a: PageCheck, b: PageCheck) => b.at - a.at || a.name.localeCompare(b.name);

async function read(prefix: string): Promise<{ key: string; value: unknown }[]> {
  const kv = mini.kv, ws = workspace();
  return kv.getPrefix ? kv.getPrefix<unknown>(prefix, CHECKS_MAX, ws)
    : Promise.all((await kv.list(prefix, ws)).slice(0, CHECKS_MAX).map(async (key) => ({ key, value: await kv.get<unknown>(key, ws) })));
}

let reading = 0, flying = 0, workspaceVisit = 0;
/** A read under way began before the change just made and would put the old state back: read once more instead. */
const again = (): void => { if (flying) void loadChecks(); };
/** Read every check and its results. A read that ends in another workspace changes nothing; one that a newer read overtook ends with that one, so whoever waits finds the checks. */
export const loadChecks = (): Promise<void> => (latest = readChecks());
let latest: Promise<void> = Promise.resolve();
async function readChecks(): Promise<void> {
  const mine = ++reading, ws = workspace(), visit = workspaceVisit;
  flying++;
  try {
    // Checks are shown even when the tasks they became can't be read.
    const [items, facts, made] = await Promise.all([read(CHECK_PREFIX), read(RUNS_PREFIX), read(TASK_PREFIX).catch(() => null)]);
    if (visit !== workspaceVisit || ws !== workspace()) return;
    if (mine !== reading) return await latest;
    checks.value = items.map((r) => parseCheck(r.value, r.key.slice(CHECK_PREFIX.length))).filter((c): c is PageCheck => !!c).sort(byAge);
    runs.value = Object.fromEntries(facts.map((r) => [r.key.slice(RUNS_PREFIX.length), parseRuns(r.value)]));
    if (made) tasks.value = Object.fromEntries(made.flatMap((r) => { const t = parseTask(r.value); return t ? [[r.key.slice(TASK_PREFIX.length), t]] : []; }));
    loaded.value = "ready";
  } catch { if (visit === workspaceVisit && ws === workspace() && mine === reading && loaded.peek() !== "ready") loaded.value = "unavailable"; }
  finally { flying--; }
}

/** Keep a check, new or changed. Rejects when it could not be stored. */
export async function saveCheck(c: PageCheck): Promise<void> {
  if (!checks.peek().some((x) => x.id === c.id) && checks.peek().length >= CHECKS_MAX) throw new Error(`Mini keeps up to ${CHECKS_MAX} page checks. Delete one first.`);
  await mini.kv.set(CHECK_PREFIX + c.id, c, workspace());
  checks.value = [...checks.peek().filter((x) => x.id !== c.id), c].sort(byAge);
  again();
}
export const newCheckId = (): string => uid("check");
export const checkById = (id: string): PageCheck | undefined => checks.peek().find((c) => c.id === id);

/** Change something the person pressed; a failure is said, and nothing on screen pretends it was kept. */
export async function change(c: PageCheck): Promise<boolean> {
  try { await saveCheck(c); return true; } catch (e) { mini.ui.toastError((e as Error).message || "The change couldn't be saved."); return false; }
}
export const rename = (c: PageCheck, name: string): Promise<boolean> => { const n = checkName(name); return n && n !== c.name ? change({ ...c, name: n }) : Promise.resolve(true); };
export async function duplicate(c: PageCheck): Promise<void> {
  if (await change({ ...c, id: newCheckId(), name: checkName(`${c.name.slice(0, 72)} copy`), at: Date.now() })) quietToast("Duplicated.");
}
const withTask = (id: string, t: CheckTask | null): void => { const { [id]: _was, ...rest } = tasks.peek(); tasks.value = t ? { ...rest, [id]: t } : rest; };
/** Remember the task a check's failure became. False when it could not be stored: it is then known only until the Browser closes. */
export async function keepTask(id: string, t: CheckTask): Promise<boolean> {
  withTask(id, t);
  try { await mini.kv.set(TASK_PREFIX + id, t, workspace()); return true; } catch { return false; } finally { again(); }
}
/** Let go of it, so a later failure can become a task of its own. `ws`: the workspace it was remembered in, when that may have changed. */
export async function forgetTask(id: string, ws = workspace()): Promise<void> {
  if (ws === workspace()) withTask(id, null);
  await mini.kv.delete(TASK_PREFIX + id, ws).catch(() => {});
  again();
}
/** Take a check away, with Undo. Its results, its task and its picture go with it and come back with it. */
export async function remove(c: PageCheck): Promise<void> {
  const ws = workspace(), had = runs.peek()[c.id], task = tasks.peek()[c.id], shot = await picture(c.id);
  const runsKey = RUNS_PREFIX + c.id, shotKey = PICTURE_PREFIX + c.id, taskKey = TASK_PREFIX + c.id;
  try { await mini.kv.delete(CHECK_PREFIX + c.id, ws); } catch { mini.ui.toastError("The page check couldn't be deleted."); return; }
  await Promise.allSettled([runsKey, shotKey, taskKey].map((k) => mini.kv.delete(k, ws)));
  checks.value = checks.peek().filter((x) => x.id !== c.id);
  const { [c.id]: _gone, ...rest } = runs.peek();
  runs.value = rest;
  withTask(c.id, null);
  again();
  const p = panel.peek();
  if (p?.view === "check" && p.id === c.id) panel.value = { view: "list" };
  quietToast(`Deleted “${c.name}”.`, {
    label: "Undo",
    run: () => void (async () => {
      if (workspace() !== ws || !(await change(c))) return;
      if (had) { runs.value = { ...runs.peek(), [c.id]: had }; await mini.kv.set(runsKey, had, ws).catch(() => {}); }
      if (task) { withTask(c.id, task); await mini.kv.set(taskKey, task, ws).catch(() => {}); }
      if (shot) await mini.kv.set(shotKey, shot, ws).catch(() => {});
    })(),
  }, 10_000);
}

/** The last failing picture of a check, or null. */
export async function picture(id: string): Promise<Picture | null> {
  try { return parsePicture(await mini.kv.get<unknown>(PICTURE_PREFIX + id, workspace())); } catch { return null; }
}

/** Keep how a run went: the small facts, the last run in full, and its picture (a run that passed takes the old picture away). */
export async function keepRun(id: string, o: Outcome, more: { errors: readonly unknown[] | null; url?: string; width?: number; shot: Picture | null }): Promise<void> {
  if (!checkById(id)) return;
  const ws = workspace(), at = Date.now();
  let kept = false;
  try {
    if (more.shot) { await mini.kv.set(PICTURE_PREFIX + id, more.shot, ws); kept = true; }
    else if (!o.stopped) await mini.kv.delete(PICTURE_PREFIX + id, ws);
  } catch { kept = false; }
  const next = addRun(runs.peek()[id] ?? { facts: [] }, o, { at, errors: more.errors, url: more.url, width: more.width, hasPicture: kept });
  runs.value = { ...runs.peek(), [id]: next };
  // A task in another app can't be told that this passes again, so there is nothing left to remember it for.
  if (o.ok && tasks.peek()[id] && !tasks.peek()[id]?.id) await forgetTask(id);
  await mini.kv.set(RUNS_PREFIX + id, next, ws).catch(() => { quietToast("The result couldn't be saved. It stays here until the Browser closes."); });
}

export const saveFile = (c: PageCheck): void => { if (!saveBlob(fileName(c), toFile(c), "application/json")) mini.ui.toastError("This window can't save files."); };
/** Open a check from a file: it is kept and shown, never run by itself. Answers what was wrong, or null. */
export async function openFile(f: Pick<File, "size" | "text">): Promise<string | null> {
  if (f.size > FILE_CHARS_MAX * 2) return FILE_SAY.too_big;
  const text = await f.text().catch(() => null);
  if (text === null) return "That file couldn't be read.";
  const c = fromFile(text, newCheckId(), Date.now());
  if (typeof c === "string") return FILE_SAY[c];
  if (!(await change(c))) return "The page check couldn't be saved.";
  panel.value = { view: "check", id: c.id };
  quietToast("Opened. Read its steps before you run it.");
  return null;
}

/** Live results of the run on screen, for the panel. */
export interface RunView { checkId: string; name: string; steps: readonly StepResult[]; tabId?: string; done?: Outcome; queue: number }
export const runView = signal<RunView | null>(null);

/** Read again when another Browser view (or another workspace) changes what is kept. Returns the way to stop. */
export function watchChecks(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, shown = workspace();
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => void loadChecks(), 250); };
  const offs = [
    mini.on("storage.changed", (e) => { if (e.appId === mini.app.id && e.workspace === workspace() && typeof e.key === "string" && (e.key.startsWith(CHECK_PREFIX) || e.key.startsWith(RUNS_PREFIX) || e.key.startsWith(TASK_PREFIX))) soon(); }),
    mini.on("context", () => { if (workspace() === shown) return; shown = workspace(); workspaceVisit++; checks.value = []; runs.value = {}; tasks.value = {}; loaded.value = "loading"; soon(); }),
  ];
  void loadChecks();
  return () => { clearTimeout(timer); offs.forEach((f) => { f(); }); };
}
