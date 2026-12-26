// "Use my data" in the preview (Labs, docs/design/builder-real-preview.md). Builder's preview reaches no other app, so an app that
// reads the person's notes shows a sample there. On the person's press, outside the app's page, Builder reads the very actions
// they pressed Allow for and hands the answers to that page, which is locked first (lockPage.ts). The page only asks, over the
// preview's own channel; the id and the input are checked here, on Builder's side.
//
// Nothing here is kept: the answers go from Mini to the frame and nowhere else, and the frame's own storage ends with it. The
// smoke run, the pictures, the sizes and the earlier version run in frames of their own, which never get an answer.
// Pure: no DOM, no Preact.
import type { Draft } from "../types";
import { type CatalogAction, usedActions } from "./crossApp";
import { lockable } from "./lockPage";
import type { ReachOptions } from "./reach";

export const REAL_PREVIEW_SETTING = "labsRealPreview";
export const realPreviewOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[REAL_PREVIEW_SETTING] === true;

export const REAL_LIMITS = { inputChars: 20_000, answerChars: 16_000_000, reads: 300, atOnce: 6, waiting: 60, waitMs: 30_000 } as const;

/**
 * The apps whose reads stay on this computer: none of them can fetch from a website, so what a page writes in an input goes no
 * further. app-real-preview.test.ts holds this against their manifests. Any other app shows its data once this one is installed.
 */
const LOCAL_APPS: ReadonlySet<string> = new Set([
  "belongings", "bills", "chores", "cookbook", "files", "flashcards", "focus", "habits", "keepintouch", "notes", "schedule", "sharedcosts", "spending", "teamboard", "trips",
]);
export const isLocalRead = (id: string): boolean => LOCAL_APPS.has(id.split(".")[0] ?? "");

/** What the preview may show of the person's own: the actions, and the names of the apps they belong to. */
export interface RealReads {
  ids: string[];
  apps: string[];
}

/**
 * The person's own data this draft may show in the preview, or null. Only for a page that was made here from the first version on
 * (`Turn.mine`; a teammate's app, a suggested version and a session's turn are not), and only the reads it names in plain text that this Mini lists as
 * read-only. The page was kept, so the person has pressed Allow for each of them.
 */
export function realReads(draft: Draft, catalog: readonly CatalogAction[]): RealReads | null {
  const { app } = draft;
  const turn = app?.turns[app.head];
  if (!app || !turn?.mine || draft.fromTeam || app.snapshots[turn.sha] !== app.html || !lockable(app.html)) return null;
  const used = usedActions(app.html);
  if (used.dynamic) return null;
  const reads = used.ids.flatMap((id) => (isLocalRead(id) ? catalog.filter((a) => a.id === id) : []));
  return reads.length ? { ids: reads.map((a) => a.id), apps: [...new Set(reads.map((a) => a.app))] } : null;
}

/** "Notes and Board". */
export const appList = (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Reads one action for the person. Rejects with words they can read. */
export type RealRead = (action: string, input: Record<string, unknown>) => Promise<unknown>;

const NOT_HERE = "This shows once the app is in your Mini.";

/**
 * The parent's side of a locked preview: answers the page's reads of `ids` and of nothing else. The page's script is not trusted, so
 * each message is read strictly, the number of reads is bounded, and an answer that is too large is refused. `dispose` (the
 * preview reloaded, closed or went back to sample data) drops what is still on its way.
 */
export function previewReader(ids: readonly string[], read: RealRead, reply: (body: { id: number; output?: string; error?: string }) => void) {
  const allowed = new Set(ids);
  const line: { id: number; action: string; input: Record<string, unknown> }[] = [];
  let asked = 0;
  let open = 0;
  let over = false;
  const next = () => {
    while (!over && open < REAL_LIMITS.atOnce) {
      const ask = line.shift();
      if (!ask) return;
      open += 1;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("Mini took too long to answer.")), REAL_LIMITS.waitMs); });
      Promise.race([Promise.resolve().then(() => read(ask.action, ask.input)), late])
        .then((output) => {
          const text = JSON.stringify(output ?? null);
          return text.length > REAL_LIMITS.answerChars ? { error: "The answer was too large for the preview." } : { output: text };
        })
        .catch((e: unknown) => ({ error: (e instanceof Error && e.message.trim()) || "Mini could not read it." }))
        .then((body) => {
          clearTimeout(timer);
          open -= 1;
          if (!over) reply({ id: ask.id, ...body });
          next();
        });
    }
  };
  return {
    onEvent(event: Record<string, unknown>): void {
      const { id, action, input } = event;
      if (over || event.type !== "use" || typeof id !== "number" || !Number.isSafeInteger(id)) return;
      const refused = typeof action !== "string" || !allowed.has(action) ? NOT_HERE
        : !input || typeof input !== "object" || Array.isArray(input) || JSON.stringify(input).length > REAL_LIMITS.inputChars ? "The app asked for this in a way Mini cannot read."
        : asked >= REAL_LIMITS.reads || line.length >= REAL_LIMITS.waiting ? "The preview has read enough for now. Reload it to read again."
        : undefined;
      if (refused || typeof action !== "string") { reply({ id, error: refused ?? NOT_HERE }); return; }
      asked += 1;
      line.push({ id, action, input: input as Record<string, unknown> });
      next();
    },
    dispose(): void {
      over = true;
      line.length = 0;
    },
  };
}

/**
 * Serialised into the locked page: `reach` (reach.ts `previewReach`) with `mini.use` answered by Builder over the preview channel in
 * place of the samples. The channel's name is readable by the app's own script, so Builder treats every read as the app's.
 */
export function bootRealUse<R extends ReachOptions>(win: Window, cfg: { channel: string }, reach: R): R & { sampleUse(action: string, input?: unknown): Promise<string> } {
  const waiting = new Map<number, { done(text: string): void; fail(e: Error): void }>();
  let last = 0;
  win.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "use-result") return;
    const w = waiting.get(d.id);
    if (!w) return;
    waiting.delete(d.id);
    if (typeof d.output === "string") w.done(d.output);
    else w.fail(new Error(typeof d.error === "string" && d.error ? d.error : "Mini could not read it."));
  });
  const { sampleUse: made } = reach as { sampleUse?: (action: string) => string | undefined };
  const sampleUse = (action: string, input?: unknown) => new Promise<string>((done, fail) => {
    // Website data and website APIs (webData.ts, siteCalls.ts): Builder may not use them, so what they answer stays made up here too.
    const rows = action.startsWith("d_") || action.includes("/") ? made?.(action) : undefined;
    if (rows !== undefined) return done(rows);
    last += 1;
    const payload = JSON.stringify({ type: "use", id: last, action, input: input ?? {} });
    waiting.set(last, { done, fail });
    win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload }, "*");
  });
  return { ...reach, sampleUse };
}
