// Opening one note, task, event or file in its own app: `mini.show("note", id)` (docs/design/builder-app-opens.md). The app names
// what it is and its id; Mini's shell opens it in Notes, Board, Schedule or Files beside the made app, through the standard hand-off
// (`show.note`, `show.task`, `show.event` and `show.file`, CONTRACT § 3.8). Each of those apps says in its manifest that it takes
// one, so the made app needs no right to open other apps' views (`shell.views`), and only the id travels. It is built like
// `mini.open` (links.ts), and the same is true of it: the rules here (a real press just before, one thing per press) keep an honest
// app well behaved and are not a security boundary.
//
// A model is told about it, and a new app may call it, only while the Builder setting `labsOpens` is on. An app that has it already
// keeps it, and a change to such an app is told how to call it whatever the switch says.
// Pure: no DOM at module level, no Preact. `bootShows` is serialised with `toString()`, so it references nothing outside its body.
import type { OpenAnswer } from "./links";
import type { RepairProblem } from "./prompt";

/** The Builder app's own Labs switch (manifest setting, off by default). */
export const SHOWS_SETTING = "labsOpens";
export const showsOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[SHOWS_SETTING] === true;

/** `mini.show` as a call or a test, never `somemini.show` or `x.mini.show`. */
export const SHOW_USE = /(?<![\w$.])mini\s*\.\s*show(?![\w$])/;
/** How long after a press something may still be opened, where the browser does not say so itself (ms). */
export const SHOW_PRESS_MS = 5000;
/** What `mini.show` says in the preview and the smoke run, where nothing opens. */
export const PREVIEW_SHOW_MESSAGE = "This opens once the app is added to Mini. Nothing opens in this preview.";

/**
 * What the app may open: the intent that opens it, the one field of it that is sent and its longest, and the app that takes it, for
 * the sentence when it is not here. The intents are the ones those apps declare (their manifests, `@mini/sdk/showItem`).
 */
export const SHOW_KINDS = {
  note: { intent: "show.note", field: "id", max: 256, app: "Notes" },
  task: { intent: "show.task", field: "id", max: 256, app: "Board" },
  event: { intent: "show.event", field: "id", max: 256, app: "Schedule" },
  file: { intent: "show.file", field: "path", max: 1024, app: "Files" },
} as const;

/** How the app calls it, for the models: the planner, the builder and a change (engine.ts). Not in platform.ts, whose table every app gets. */
export const SHOWS_TEXT = `OPENING A THING IN ITS OWN APP
- When the page shows notes, tasks, events or files read from Notes, Board, Schedule or Files, make each row's name a button that opens that very thing: const note = await mini.show("note", id), mini.show("task", id), mini.show("event", id) or mini.show("file", path). The id is the one the read gave (for an event id + "@" + day, for a file its path); a row without one, like a private event, stays plain text. It opens beside this app, with no permission.
- Only from a button press, one thing for each press, never in a job or a tool. Test first: if (typeof mini !== "undefined" && mini.show). Nothing else can be opened this way.
- It never fails: note is "" when it opened, else one plain sentence to show near the row. Builder's preview opens nothing and says so in note, so never put it in TRY.`;

/** `SHOWS_TEXT` when the switch is on, or when the app being changed already opens things; else nothing. */
export const showsText = (on: boolean | undefined, before?: string): string => (on || (before !== undefined && SHOW_USE.test(before)) ? SHOWS_TEXT : "");

/** With the switch off, an app that did not have `mini.show` before this turn may not gain it: a problem for a repair turn. */
export function showProblems(html: string, on: boolean | undefined, before?: string): RepairProblem[] {
  if (on || !SHOW_USE.test(html) || (before !== undefined && SHOW_USE.test(before))) return [];
  return [{ code: "show.off", message: "The app calls mini.show, which it cannot use. Take it out and show the row as plain text." }];
}

interface ShowConfig {
  kinds: Readonly<Record<string, { intent: string; field: string; max: number; app: string }>>;
  pressMs: number;
  preview: string;
}

/** The source the generated page runs after the runtime, only for an app whose script uses `mini.show`. */
export function showBootSource(): string {
  const config: ShowConfig = { kinds: SHOW_KINDS, pressMs: SHOW_PRESS_MS, preview: PREVIEW_SHOW_MESSAGE };
  return `\n(${bootShows.toString()})(window,${JSON.stringify(config)});`;
}

type ShowHost = { show?(intent: string, data: Record<string, unknown>): Promise<OpenAnswer> } | null;

/** Adds `mini.show(kind, id)` through the runtime's `__mb.plug`. It never rejects: "" when it opened, else one plain sentence. */
function bootShows(win: Window & { __mb?: unknown }, cfg: ShowConfig) {
  const mb = win.__mb as { plug?: (plug: (host: unknown) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  // Taken now, before the app's script can replace it. Older web views do not have it; the time of the press stands in.
  const activation = (win.navigator as { userActivation?: { isActive: boolean } }).userActivation;
  let pressedAt = 0;
  for (const type of ["pointerdown", "click", "keydown"]) {
    win.addEventListener(type, (e) => { if (e.isTrusted) pressedAt = Date.now(); }, true);
  }
  let asking = false;

  mb.plug((host) => ({
    show: async (kind: unknown, id: unknown): Promise<string> => {
      const named = String(kind);
      const way = Object.hasOwn(cfg.kinds, named) ? cfg.kinds[named] : undefined;
      if (!way) return "Only a note, a task, an event or a file can be opened in its own app.";
      const key = typeof id === "string" ? id : typeof id === "number" ? String(id) : "";
      // Text only, and never cut to fit. "undefined" is a row the read gave no id for, as a private event has none.
      if (!key.trim() || key.length > way.max || /\p{Cc}|^(?:undefined|null)(?:@|$)/u.test(key)) return `This ${named} cannot be opened from here.`;
      const to = host as ShowHost;
      if (!to || typeof to.show !== "function") return cfg.preview;
      if (asking) return "Mini is already opening something from this app.";
      // One press, one thing: the press is used up here, so a script cannot ask again until the person presses again.
      const pressed = pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive);
      if (!pressed) return "Something is opened only when you press a button for it.";
      pressedAt = 0;
      asking = true;
      try {
        const answer = await to.show(way.intent, { [way.field]: key });
        if (answer.ok || answer.status === "cancelled") return "";
        if (answer.status === "none") return `${way.app} is not installed here, or it is turned off.`;
        return answer.message || `${way.app} could not open it. Try again.`;
      } catch (e) {
        return (e instanceof Error && e.message) || `${way.app} could not open it. Try again.`;
      } finally {
        asking = false;
      }
    },
  }));
}
