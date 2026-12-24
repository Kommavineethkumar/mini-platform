// Handing one thing from a generated html app to another app: `mini.send("task", { title, notes, due })`
// (docs/design/builder-app-sends.md). The app names a task, a note or an event; Mini's own dialog (the shell's chooser for
// `create.task`, `create.note` and `create.event`, CONTRACT § 3.8) shows the person what is sent and which app takes it, and
// nothing is added unless they confirm there. It is built like `mini.open` (links.ts), and the same is true of it: the rules
// here (a real press just before, one thing per press) keep an honest app well behaved and are not a security boundary. The
// dialog is drawn outside the page.
//
// A model is told about it, and a new app may call it, only while the Builder setting `labsSends` is on. An app that has it
// already keeps it, and a change to such an app is told how to call it whatever the switch says.
// Pure: no DOM at module level, no Preact. `bootSends` is serialised with `toString()`, so it references nothing outside its body.
import type { OpenAnswer } from "./links";
import type { RepairProblem } from "./prompt";

/** The Builder app's own Labs switch (manifest setting, off by default). */
export const SENDS_SETTING = "labsSends";
export const sendsOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[SENDS_SETTING] === true;

/** `mini.send` as a call or a test, never `somemini.send` or `x.mini.send`. */
export const SEND_USE = /(?<![\w$.])mini\s*\.\s*send(?![\w$])/;
/** How long after a press something may still be sent, where the browser does not say so itself (ms). */
export const SEND_PRESS_MS = 5000;
/** What `mini.send` says in the preview and the smoke run, where nothing is sent. */
export const PREVIEW_SEND_MESSAGE = "This works once the app is added to Mini. Nothing is sent from this preview.";

/** The most of each part that is sent: what the host takes (crates/mini-host/src/intents.rs, in bytes), and Board's 200 characters for a title. */
export const SEND_LIMITS = { titleChars: 200, titleBytes: 500, notesBytes: 20_000, textBytes: 1024 * 1024 } as const;

/** What the app may hand over, and the standard intent that carries it. */
export const SEND_KINDS = {
  task: { intent: "create.task", many: "tasks" },
  note: { intent: "create.note", many: "notes" },
  event: { intent: "create.event", many: "events" },
} as const;
export type SendIntent = (typeof SEND_KINDS)[keyof typeof SEND_KINDS]["intent"];

/** The names of Mini's own apps that take these, for `to`: the answer only carries the app's id. Another app stays unnamed. */
export const RECEIVERS: Readonly<Record<string, string>> = { "dev.mini.teamboard": "Board", "dev.mini.notes": "Notes", "dev.mini.schedule": "Schedule" };

/** The view of a generated app (generate.ts), which the app that took something can open again. */
export const SEND_BACK_VIEW = "main";

/** What Mini's shell answered about one thing sent. `handler` is `<app id>/<action or view>`. */
export interface SendAnswer extends OpenAnswer {
  handler?: string;
}

/** What `mini.send` resolves to. */
export interface SendResult {
  sent: boolean;
  /** The app that took it, when it is one of Mini's own; else empty. */
  to: string;
  /** What to keep on the record and show in place of the button once it is sent: "Added to Board", "Opened in Schedule". Else empty. */
  mark: string;
  /** One plain sentence to show next to the button, or empty. */
  text: string;
}

/** How the app calls it, for the models: the planner, the builder and a change (engine.ts). Not in platform.ts, whose table every app gets. */
export const SENDS_TEXT = `ADDING TO THE PERSON'S OTHER APPS (this replaces every line that says an app cannot change or add to another app)
- const out = await mini.send("task", { title, notes, due }), mini.send("note", { title, text }) or mini.send("event", { title, start, end, notes }) hands one task, note or event to another app, like Board, Notes or Schedule, with no permission. Mini shows the person what is sent and which app takes it, and it is added only when they confirm there. A task and an event need a title, a note needs its text; due is "YYYY-MM-DD", start and end are a Date or a local time like "2026-12-28T10:00".
- Use it only when the request says that something should go to the person's tasks, notes or calendar, or to another app. Nothing else in Mini can be added to.
- Only from a button press, with a plain label like "Add to my tasks", "Save as a note" or "Add to my calendar", and never in a job or a tool. Test first: if (typeof mini !== "undefined" && mini.send). One thing for each press: for many things make one note with a list.
- It never fails. out is { sent, to, mark, text }. When out.sent is true, save out.mark (like "Added to Board") on that record and show it in place of the button, also after the app is opened again, so that it is not added twice. Whenever out.text is not empty, show it beside the button; it is empty when the person pressed Cancel, and it says so when no app here takes the thing yet.
- Builder's preview sends nothing and says so in out.text, so never put it in TRY.`;

/** `SENDS_TEXT` when the switch is on, or when the app being changed already hands things over; else nothing. */
export const sendsText = (on: boolean | undefined, before?: string): string => (on || (before !== undefined && SEND_USE.test(before)) ? SENDS_TEXT : "");

/** With the switch off, an app that did not have `mini.send` before this turn may not gain it: a problem for a repair turn. */
export function sendProblems(html: string, on: boolean | undefined, before?: string): RepairProblem[] {
  if (on || !SEND_USE.test(html) || (before !== undefined && SEND_USE.test(before))) return [];
  return [{ code: "send.off", message: "The app calls mini.send, which it cannot use. Take it out; to use something in another app, the person can copy the text." }];
}

interface SendConfig {
  kinds: Readonly<Record<string, { intent: string; many: string }>>;
  limits: typeof SEND_LIMITS;
  apps: Readonly<Record<string, string>>;
  view: string;
  pressMs: number;
  preview: string;
}

/** The source the generated page runs after the runtime, only for an app whose script uses `mini.send`. */
export function sendBootSource(): string {
  const config: SendConfig = { kinds: SEND_KINDS, limits: SEND_LIMITS, apps: RECEIVERS, view: SEND_BACK_VIEW, pressMs: SEND_PRESS_MS, preview: PREVIEW_SEND_MESSAGE };
  return `\n(${bootSends.toString()})(window,${JSON.stringify(config)});`;
}

type SendHost = { send?(intent: string, data: Record<string, unknown>): Promise<SendAnswer> } | null;

/** Adds `mini.send(kind, item)` through the runtime's `__mb.plug`. It never rejects. */
function bootSends(win: Window & { __mb?: unknown }, cfg: SendConfig) {
  const mb = win.__mb as { plug?: (plug: (host: unknown) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  // Taken now, before the app's script can replace it. Older web views do not have it; the time of the press stands in.
  const activation = (win.navigator as { userActivation?: { isActive: boolean } }).userActivation;
  let pressedAt = 0;
  for (const type of ["pointerdown", "click", "keydown"]) {
    win.addEventListener(type, (e) => { if (e.isTrusted) pressedAt = Date.now(); }, true);
  }
  let asking = false;

  const encoder = new TextEncoder();
  const size = (s: string) => encoder.encode(s).length;
  const words = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
  /** A title is one line. A longer one is cut, which the person sees in Mini's dialog. */
  const line = (v: unknown) => {
    const s = words(v).replace(/\s+/g, " ");
    const { titleChars: chars, titleBytes: bytes } = cfg.limits;
    if (s.length <= chars && size(s) <= bytes) return s;
    const kept = Array.from(s).slice(0, chars);
    while (kept.join("").length > chars - 1 || size(kept.join("")) > bytes - 3) kept.pop();
    return `${kept.join("").trimEnd()}…`;
  };
  /** A day or a moment: undefined when none was given, null when it cannot be read. "2026-12-28" is that day here, not midnight UTC. */
  const when = (v: unknown): { at: Date; day: boolean } | null | undefined => {
    if (v === undefined || v === null || v === "") return undefined;
    const day = typeof v === "string" ? /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(v) : null;
    if (day) {
      const at = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
      return at.getMonth() === Number(day[2]) - 1 && at.getDate() === Number(day[3]) ? { at, day: true } : null;
    }
    if (typeof v !== "string" && typeof v !== "number" && Object.prototype.toString.call(v) !== "[object Date]") return null;
    const at = new Date(typeof v === "string" ? v.trim() : (v as number | Date));
    return Number.isNaN(at.getTime()) ? null : { at, day: false };
  };
  const dayText = (d: Date) => `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  /** What goes to Mini for `item`, or the sentence that says why nothing does. */
  const read = (kind: string, item: Record<string, unknown>): Record<string, unknown> | string => {
    const title = line(item.title);
    if (kind === "note") {
      const text = words(item.text);
      if (!text && !title) return "There is nothing in the note yet, so it was not sent.";
      if (size(text) > cfg.limits.textBytes) return "That note is too long to send.";
      return text ? { ...(title ? { title } : {}), text } : { text: title };
    }
    if (!title) return kind === "task" ? "The task has no name yet, so it was not sent." : "The event has no name yet, so it was not sent.";
    const notes = words(item.notes);
    if (size(notes) > cfg.limits.notesBytes) return "The notes are too long to send. Make them shorter.";
    const out: Record<string, unknown> = { title, ...(notes ? { notes } : {}) };
    if (kind === "task") {
      const due = when(item.due);
      if (due === null) return "The due date could not be read, so the task was not sent.";
      return due ? { ...out, due: dayText(due.at) } : out;
    }
    const start = when(item.start), end = when(item.end);
    if (start === null || end === null) return "The time could not be read, so the event was not sent.";
    if (start && end && end.at < start.at) return "The event ends before it starts, so it was not sent.";
    const moment = (m: { at: Date; day: boolean }) => (m.day ? dayText(m.at) : m.at.getTime());
    return { ...out, ...(start ? { start: moment(start) } : {}), ...(end ? { end: moment(end) } : {}) };
  };

  mb.plug((host) => ({
    send: async (kind: unknown, item: unknown): Promise<SendResult> => {
      const not = (text: string, to = ""): SendResult => ({ sent: false, to, mark: "", text });
      const named = String(kind);
      const way = Object.hasOwn(cfg.kinds, named) ? cfg.kinds[named] : undefined;
      if (!way) return not("Only a task, a note or an event can be sent to another app.");
      let data: Record<string, unknown> | string;
      try {
        data = read(named, (item && typeof item === "object" ? item : {}) as Record<string, unknown>);
      } catch {
        data = "That could not be read, so it was not sent.";
      }
      if (typeof data === "string") return not(data);
      const to = host as SendHost;
      if (!to || typeof to.send !== "function") return not(cfg.preview);
      if (asking) return not("Mini is already asking about something from this app.");
      // One press, one thing: the press is used up here, so a script cannot ask again until the person presses again.
      const pressed = pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive);
      if (!pressed) return not("Something is sent only when you press a button for it.");
      pressedAt = 0;
      asking = true;
      try {
        const answer = await to.send(way.intent, { ...data, back: { view: cfg.view, params: {} } });
        const id = String(answer.handler ?? "").split("/")[0] ?? "";
        const app = Object.hasOwn(cfg.apps, id) ? String(cfg.apps[id]) : "";
        // An app that opens it in a view of its own has not kept it yet: the person finishes there.
        if (answer.ok && answer.status === "opened") return { sent: true, to: app, mark: app ? `Opened in ${app}` : "Opened", text: `It is open in ${app || "the app you chose"}. Save it there to keep it.` };
        if (answer.ok) return { sent: true, to: app, mark: app ? `Added to ${app}` : "Added", text: "" };
        if (answer.status === "cancelled") return not("");
        if (answer.status === "none") return not(`No app in Mini takes ${way.many} yet. Get one in the Library.`);
        if (answer.status === "pending") return not(`${app || "The other app"} is waiting for your approval in Requests.`, app);
        return not(answer.message || "It could not be sent. Try again.", app);
      } catch (e) {
        return not((e instanceof Error && e.message) || "It could not be sent. Try again.");
      } finally {
        asking = false;
      }
    },
  }));
}
