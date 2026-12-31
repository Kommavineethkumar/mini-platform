// Intents (CONTRACT § 3.8), the shell's side: pure helpers for the chooser (frame/IntentChooser.tsx).
// Which handlers fit the data, the remembered "Always use this" choice (core setting `intents.defaults`,
// `{ [intent]: handlerId }`), plain-words labels and the one-line summary of what is being sent.
import * as MINI from "@mini/types/appIds";
import { headOf } from "./headOf";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { IntentHandler } from "@mini/types";
import { isMiniAppId } from "@mini/types/appNames";
import { type PreviewLine, readText } from "./intentPreview";
import { clockTime } from "./offlineModel";

export const DEFAULTS_KEY = "intents.defaults";

const scheme = (url: unknown) => (typeof url === "string" ? /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() : undefined);

/** Handlers that take this data: a handler with `schemes` only takes data whose `url` has one of them. */
export function fitting(handlers: readonly IntentHandler[], data: Record<string, unknown>): IntentHandler[] {
  return handlers.filter((h) => !h.schemes?.length || (scheme(data.url) !== undefined && h.schemes.includes(scheme(data.url)!)));
}

/**
 * The remembered handler for `intent`, if it is still among `handlers`. When the app the person chose moved its handler (Notes'
 * "Save to Notes" went from a silent action to its capture sheet, so the id changed), the choice still counts for that app's
 * one handler left, but only when that one opens a view: a choice is never carried onto something that acts without showing
 * the person anything. Two handlers of that app, or none that opens a view, and Mini asks again.
 */
export function rememberedFor(defaults: unknown, intent: string, handlers: readonly IntentHandler[]): IntentHandler | undefined {
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) return undefined;
  const id = (defaults as Record<string, unknown>)[intent];
  if (typeof id !== "string") return undefined;
  const same = handlers.find((h) => h.id === id);
  if (same) return same;
  const app = handlerApp(id);
  const ofApp = handlers.filter((h) => h.appId === app);
  return ofApp.length === 1 && ofApp[0]?.kind === "view" ? ofApp[0] : undefined;
}

/** `defaults` with `intent` set to `handlerId` (or removed with null). */
export function withDefault(defaults: unknown, intent: string, handlerId: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (defaults && typeof defaults === "object" && !Array.isArray(defaults)) for (const [k, v] of Object.entries(defaults)) if (typeof v === "string") out[k] = v;
  if (handlerId) out[intent] = handlerId; else delete out[intent];
  return out;
}

// ---------------------------------------------------------------- links from other apps (flow BRW-24)
// `open.url` is remembered per kind of link, not per intent: a web link and a file link usually want different apps. The key in
// `intents.defaults` is `open.url:<kind>`; a plain `open.url` choice from before still counts for every kind until it is changed.

export type LinkKind = "web" | "mail" | "file";
export const LINK_KINDS: readonly LinkKind[] = ["web", "mail", "file"];
const KIND_NOUN: Record<LinkKind, string> = { web: "web links", mail: "mail links", file: "file links" };
export const linkKindNoun = (k: LinkKind) => KIND_NOUN[k];

/** The kind of a link by its scheme, or null for one Mini has no kind for. */
export function linkKind(url: unknown): LinkKind | null {
  const s = scheme(url);
  return s === "http" || s === "https" ? "web" : s === "mailto" ? "mail" : s === "file" ? "file" : null;
}

// ---------------------------------------------------------------- files from other apps
// `open.file` is remembered per kind of file, as a link is per kind of link: the app for PDFs says nothing about code. The host
// decides who can open a file (a handler's `types` and `extensions`); a kind only says what one choice covers.

export type FileKind = "pdf" | "picture" | "media" | "table" | "text" | "other";
const FILE_NOUN: Record<FileKind, string> = { pdf: "PDFs", picture: "pictures", media: "sound and video", table: "spreadsheets", text: "text and code files", other: "other files" };
const PICTURE = /^(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|svg)$/, MEDIA = /^(?:mp[34]|m4[av]|mov|webm|mkv|avi|wav|flac|og[gav]|aac|opus)$/;
/** Rows and columns, a CSV among them although it is text: who chose an app for code did not choose it for these. */
const TABLE = /^(?:csv|tsv|xls[xmb]?|ods|numbers)$/, TABLE_TYPE = /^(?:text\/(?:csv|tab-separated-values)|application\/(?:csv|vnd\.ms-excel.*|vnd\.openxmlformats-officedocument\.spreadsheetml\..*|vnd\.oasis\.opendocument\.spreadsheet))$/;
const OTHER = /^(?:zip|gz|tgz|bz2|xz|7z|rar|tar|dmg|pkg|exe|msi|app|deb|rpm|iso|jar|wasm|docx?|pptx?|od[tp]|pages|key|epub|ttf|otf|woff2?|sqlite|db)$/;
/** Types that are text although they do not say `text/`. */
const TEXT_TYPE = /^(?:text\/|application\/(?:.*(?:json|xml|yaml|toml|script|sql|graphql|sh|php|perl|python|ruby|tex|dart)$))/;

const fileName = (data: Record<string, unknown>) => [data.path, data.name].find((v): v is string => typeof v === "string" && !!v)?.split(/[\\/]/).pop() ?? "";

/** The kind of a file by the type its sender gave, else by the ending of its name. A name that says nothing is text, as `Makefile` is. */
export function fileKind(data: Record<string, unknown>): FileKind {
  const name = fileName(data), ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : "";
  const type = typeof data.mime === "string" ? data.mime.toLowerCase().split(";")[0]?.trim() ?? "" : "";
  if (type && type !== "application/octet-stream") {
    if (type === "application/pdf") return "pdf";
    if (TABLE_TYPE.test(type) || (type.startsWith("text/") && TABLE.test(ext))) return "table";
    if (type.startsWith("image/")) return "picture";
    if (/^(?:audio|video)\//.test(type)) return "media";
    return TEXT_TYPE.test(type) ? "text" : "other";
  }
  return ext === "pdf" ? "pdf" : PICTURE.test(ext) ? "picture" : MEDIA.test(ext) ? "media" : TABLE.test(ext) ? "table" : OTHER.test(ext) ? "other" : "text";
}

/** What the host needs to say who takes this file: its path or name and its type, never what is in it. Nothing for another intent. */
export function fileFacts(intent: string, data: Record<string, unknown>): Record<string, string> {
  if (intent !== "open.file" && intent !== "share.file") return {};
  return Object.fromEntries((["path", "name", "mime"] as const).flatMap((k) => { const v = data[k]; return typeof v === "string" && v ? [[k, v]] : []; }));
}

/** The kind one remembered choice covers, for the two intents that have kinds. */
const kindOf = (intent: string, data: Record<string, unknown>): { id: string; noun: string } | null => {
  const link = intent === "open.url" ? linkKind(data.url) : null, file = intent === "open.file" ? fileKind(data) : null;
  return link ? { id: link, noun: KIND_NOUN[link] } : file ? { id: file, noun: FILE_NOUN[file] } : null;
};

/** The `intents.defaults` key a choice for this send is remembered under. */
export function defaultKey(intent: string, data: Record<string, unknown>): string {
  const k = kindOf(intent, data);
  return k ? `${intent}:${k.id}` : intent;
}

/** What is sent, as "No app here takes {this} yet" says it: the kind of link or file for `open.url` and `open.file`, the intent's noun otherwise. */
export const choiceNoun = (intent: string, data: Record<string, unknown>): string => kindOf(intent, data)?.noun ?? wordsOf(intent).noun;
/** What a remembered app is remembered for, as "Always use this for {this}" and "You chose it for {this}" say it. */
export const choiceDoing = (intent: string, data: Record<string, unknown>): string => kindOf(intent, data)?.noun ?? wordsOf(intent).doing;

/** What only shows one thing where it lives (`@mini/sdk/showItem`), as "No app here {opens notes} yet" says it. */
const SHOWS_ONE: Readonly<Record<string, string>> = { "show.note": "opens notes", "show.task": "opens tasks", "show.event": "opens events" };
/** One record of an app made in Builder, by its set and its id: only the app that keeps it can show it, so it is asked for by name (`to`). */
export const SHOW_RECORD = "show.record";
/** Who may show it: the app that was named, with a view. Another app that takes such records too has records of its own, never this one. */
export const showsRecord = (handlers: readonly IntentHandler[], to: string | undefined): IntentHandler[] => handlers.filter((h) => !!to && h.appId === to && h.kind === "view");

/** What is said when no app here takes it. */
export function noAppWords(intent: string, data: Record<string, unknown>): string {
  if (intent === SHOW_RECORD) return "The app this is kept in is not here, or it is turned off.";
  const what = Object.hasOwn(SHOWS_ONE, intent) ? SHOWS_ONE[intent] : intent === "open.file" || intent === "open.table" ? `opens ${choiceNoun(intent, data)}` : intent === "show.file" ? "shows files in their folder" : intent === "open.terminal" ? "opens a terminal" : intent === "show.changes" ? "shows what changed in your files" : intent === "open.places" ? "opens the places a text names" : intent === "find.text" ? "finds text in your files" : intent === "open.links" ? "opens links together" : intent === "task.link" ? "keeps links on tasks" : intent === "pick.dates" ? "takes dates from a page" : intent === "create.bill" ? "keeps bills" : intent === "create.countdown" ? "counts down to a day" : intent === "create.belonging" ? "keeps what you own" : intent === "pick.booking" ? "takes a booking from a page" : intent === "make.app" ? "makes apps" : `takes ${choiceNoun(intent, data)}`;
  return `No app here ${what} yet. Get one in the Library.`;
}

/** The remembered handler for this send: by its own key, else (links and files) a choice made for all of them before kinds existed. */
export function rememberedChoice(defaults: unknown, intent: string, data: Record<string, unknown>, handlers: readonly IntentHandler[]): IntentHandler | undefined {
  const key = defaultKey(intent, data);
  return rememberedFor(defaults, key, handlers) ?? (key !== intent ? rememberedFor(defaults, intent, handlers) : undefined);
}

/** What only brings something on screen: with one app for it there is nothing to choose, and nothing is done without the person. */
const OPENS_VIEW: ReadonlySet<string> = new Set(["open.file", "open.table", "show.file", "open.terminal", "show.changes", "open.places", "find.text", "task.link", "open.links", "make.app", "builder.moldable.export", "pick.dates", "create.bill", "create.countdown", "create.belonging", "pick.booking"]);
/**
 * A link with exactly one app that can open it opens there at once, as before: the chooser is only for a real choice. So does a file,
 * a file to show in its folder, a folder for a terminal, the files that changed, the places a text names, a text to find, several links
 * together, a link for a task, a thing to make an app from, the dates of a page, a bill or a booking read on one, a day to count down to and a thing somebody bought, when that one app opens a view for it.
 */
export const opensDirectly = (intent: string, handlers: readonly IntentHandler[]) =>
  handlers.length === 1 && (intent === "open.url" || (OPENS_VIEW.has(intent) && handlers[0]?.kind === "view"));
/**
 * An app that did not come with Mini (made in Builder, or added) asks before every website it opens, whatever its page says: an
 * address can carry what the app knows to that site, and the page alone decides when it is sent. `firstParty` is the host's word; a
 * host too old to send it has no other apps, and an app the shell does not know asks. File and mail links stay on this computer.
 */
export function asksForSite(app: { firstParty?: boolean } | undefined, intent: string, data: Record<string, unknown>): boolean {
  if (intent !== "open.url" || (app && app.firstParty !== false)) return false;
  const kind = linkKind(data.url);
  return kind !== "mail" && kind !== "file";
}
/** The one handler a sender named (a Lasso shortcut's `handler`) opens a view: it is used at once, with no chooser of one. */
export const pinnedView = (handlers: readonly IntentHandler[]) => handlers.length === 1 && handlers[0]?.kind === "view";
/**
 * Nobody else to choose: the one app that takes this opens a view of Mini's own ("Ask the Agent" fills the Agent's message box),
 * which shows the person what came before anything is done with it. The chooser still shows for the only handler when it is an
 * action, since that runs unseen and an app may send without a press, so the choice is what the person agrees to (`pressedAction` is the exception); and for
 * someone else's app, since the choice is what lets the sender's words into it.
 */
export const onlyView = (handlers: readonly IntentHandler[]) => pinnedView(handlers) && isMiniAppId(handlers[0]?.appId ?? "");
/**
 * The same for an action, once the person pressed for it in the sending app (`pressedIn`, frame/IntentChooser.tsx): one of Mini's own that
 * only changes something on this device ("Start a focus block" starts it, and the notice offers Undo). One that sends something out of
 * Mini or deletes, that does not say what it does, or that is someone else's app, is still the person's choice.
 */
export const pressedAction = (handlers: readonly IntentHandler[]): boolean => {
  const h = handlers.length === 1 ? handlers[0] : undefined;
  return h?.kind === "action" && (h.sideEffect === "local" || h.sideEffect === "none") && isMiniAppId(h.appId);
};

// ---------------------------------------------------------------- an answer to a hand-off
// An app may send an intent back to the one that handed it something (`replyTo`, the host-stamped `from`): "it still fails", to the
// chat that offered the command. Only a pair Mini itself delivered counts, so naming an app is no way to reach one, or to find out
// that it is installed. In memory, for this window.
const handed = new Set<string>();
const pair = (to: string, from: string) => `${to}\n${from}`;
/** Mini delivered an intent of `from` to `to`. */
export const noteHanded = (to: string, from: string): void => { handed.add(pair(to, from)); };
/** Whether `app` may answer `to`. */
export const mayAnswer = (app: string, to: string): boolean => handed.has(pair(app, to));
/** Params an app opens a view with itself (`openView`): an intent in them came from that app, whatever they say. Only the host names another. */
export const stampSender = (params: unknown, appId: string): unknown => {
  const p = params && typeof params === "object" && !Array.isArray(params) ? (params as Record<string, unknown>) : null;
  return p && typeof p.intent === "string" && p.from !== undefined && p.from !== appId ? { ...p, from: appId } : params;
};

/** The app id of a handler id (`<appId>/<action>` or `<appId>/view:<view>`, the host's `handler_id`). */
export const handlerApp = (handlerId: string) => handlerId.split("/")[0] ?? handlerId;

export interface LinkChoice { key: string; kind: LinkKind | null; noun: string; handlerId: string; appId: string }
/** The remembered link choices, for Settings: one row per kind in a fixed order, then a choice made for every link. */
export function linkChoices(defaults: unknown): LinkChoice[] {
  if (!defaults || typeof defaults !== "object" || Array.isArray(defaults)) return [];
  const d = defaults as Record<string, unknown>;
  const out: LinkChoice[] = [];
  for (const kind of LINK_KINDS) {
    const id = d[`open.url:${kind}`];
    if (typeof id === "string" && id) out.push({ key: `open.url:${kind}`, kind, noun: KIND_NOUN[kind], handlerId: id, appId: handlerApp(id) });
  }
  const any = d["open.url"];
  if (typeof any === "string" && any) out.push({ key: "open.url", kind: null, noun: "every other link", handlerId: any, appId: handlerApp(any) });
  return out;
}

/** What the row that opens the chooser says in every app, so the window that follows says the same. */
const SEND_TO = "Send to…";
/** An intent in words: the chooser's title, what is sent ("No app here takes {noun} yet"), one of them ("Sent {one} to Board"), and what is being done ("Always use this for {doing}"). */
interface IntentWords { verb: string; noun: string; one: string; doing: string }
const LABELS: Readonly<Record<string, IntentWords>> = {
  "share.text": { verb: SEND_TO, noun: "text", one: "text", doing: "sharing text" },
  "share.url": { verb: SEND_TO, noun: "links", one: "a link", doing: "sharing links" },
  "share.file": { verb: SEND_TO, noun: "files", one: "a file", doing: "sharing files" },
  "open.url": { verb: "Open with", noun: "links", one: "a link", doing: "opening links" },
  "open.file": { verb: "Open with", noun: "files", one: "a file", doing: "opening files" },
  "open.table": { verb: "Open with", noun: "tables", one: "a table", doing: "opening tables" },
  "show.file": { verb: "Show in", noun: "files", one: "a file", doing: "showing files" },
  "show.note": { verb: "Open in", noun: "notes to open", one: "a note to open", doing: "opening notes" },
  "show.task": { verb: "Open in", noun: "tasks to open", one: "a task to open", doing: "opening tasks" },
  "show.event": { verb: "Open in", noun: "events to open", one: "an event to open", doing: "opening events" },
  "show.record": { verb: "Open in", noun: "records to open", one: "a record to open", doing: "opening records" },
  "open.terminal": { verb: "Open a terminal in", noun: "terminals", one: "a folder", doing: "opening terminals" },
  "show.changes": { verb: "Show changes in", noun: "what changed", one: "what changed", doing: "showing what changed" },
  "open.places": { verb: "Open the places in", noun: "places in files", one: "places in files", doing: "opening places in files" },
  "find.text": { verb: "Find in", noun: "text to find", one: "text to find", doing: "finding text in files" },
  "open.links": { verb: "Open together in", noun: "links to open together", one: "several links", doing: "opening links together" },
  "pick.dates": { verb: "Add dates to", noun: "dates", one: "dates from a page", doing: "adding dates from a page" },
  "pick.booking": { verb: "Add a booking to", noun: "bookings", one: "a booking from a page", doing: "adding a booking from a page" },
  "commit.message": { verb: "Use in", noun: "commit messages", one: "a commit message", doing: "using commit messages" },
  "open.pdf": { verb: "Open with", noun: "PDFs", one: "a PDF", doing: "opening PDFs" },
  "open.review": { verb: "Open with", noun: "document reviews", one: "a document review", doing: "opening document reviews" },
  "create.note": { verb: "New note", noun: "new notes", one: "a note", doing: "making a note" },
  "create.task": { verb: "New task", noun: "new tasks", one: "a task", doing: "adding a task" },
  "ask.agent": { verb: "Ask", noun: "questions", one: "a question", doing: "asking a question" },
  "create.event": { verb: "New event", noun: "new events", one: "an event", doing: "adding an event" },
  "create.bill": { verb: "Add to", noun: "bills", one: "a bill", doing: "adding a bill" },
  "create.countdown": { verb: "Add to", noun: "countdowns", one: "a day to count down to", doing: "adding a countdown" },
  "create.belonging": { verb: "Add to", noun: "belongings", one: "something you own", doing: "adding something you own" },
  "focus.start": { verb: "Start a focus block", noun: "focus blocks", one: "a focus block", doing: "starting a focus block" },
  "builder.fanout": { verb: "Make apps from these", noun: "ideas to build", one: "ideas to build", doing: "making apps from ideas" },
  "builder.moldable.export": { verb: "Open in Builder", noun: "Moldable scripts and views", one: "a Moldable script or view", doing: "exporting from Moldable to Builder" },
  "builder.suggest": { verb: "Suggest a change in", noun: "changes to apps", one: "a change to an app", doing: "suggesting changes to apps" },
  // Files' "Run a recipe on this…" (its own intent; docs/design/cross-app-flow.md)
  "recipe.run": { verb: "Run a recipe on this", noun: "recipes", one: "something to run a recipe on", doing: "running a recipe" },
  // "Add to a task…" in any app (`@mini/sdk/taskLink`)
  "task.link": { verb: "Add to a task", noun: "links to tasks", one: "a link for a task", doing: "adding links to tasks" },
  // Tables and Files open Canvas at a frame, or on what a table would look like there (`@mini/sdk/onBoards`)
  "canvas.open": { verb: "Open the board in", noun: "boards", one: "a board", doing: "opening boards" },
  // "Make an app from this…" in any app (sdk/js/src/makeApp.ts)
  "make.app": { verb: "Make an app from this", noun: "making apps", one: "something to make an app from", doing: "making an app" },
};
/** An intent an app made up itself: its name is for apps, so a person never reads it. */
const UNKNOWN: IntentWords = { verb: SEND_TO, noun: "this kind of request", one: "something", doing: "this kind of request" };
const wordsOf = (intent: string): IntentWords => (Object.hasOwn(LABELS, intent) ? LABELS[intent] : undefined) ?? UNKNOWN;
export const intentVerb = (intent: string) => wordsOf(intent).verb;
/** The chooser's title. The person asked to pick an app (`choose`): "Send to…", unless the thing is opened, shown or asked rather than sent. */
export const chooserTitle = (intent: string, choose: boolean) => (choose && /^(?:create|focus)\./.test(intent) ? SEND_TO : intentVerb(intent));
/**
 * The words on the chooser's button. An app that opens a view for it only shows the person what came ("Ask the Agent" fills the
 * message box), so nothing is sent by this press and the word is Open.
 */
export const intentPress = (intent: string, kind?: IntentHandler["kind"]) => (intent === "open.url" || intent === "open.file" || intent === "open.table" || intent === "open.terminal" || intent === "open.places" || intent === "open.links" || Object.hasOwn(SHOWS_ONE, intent) ? "Open" : intent === "show.file" || intent === "show.changes" ? "Show" : intent === "focus.start" ? "Start" : intent === "find.text" ? "Find" : kind === "view" ? "Open" : "Send");
/** One hand-off, as Activity says it: "Sent {a task} to Board". */
export const intentOne = (intent: string) => wordsOf(intent).one;

const clip = (s: string, n: number) => (s.length > n ? `${headOf(s, n - 1)}…` : s);
const str = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

/** A path as a person reads it: from the workspace folder where it says so, and its end kept when it is long, since the name is there. */
const pathWords = (v: unknown, n = 90): string => {
  const p = str(v), rest = p.startsWith(WORKSPACE) ? p.slice(WORKSPACE.length).replace(/^[\\/]+/, "") || "Workspace folder" : p;
  return rest.length > n ? `…${rest.slice(1 - n)}` : rest;
};

/** Which changes are asked for: one file by its name, several by how many, none for everything since the last commit. */
const changesWords = (data: Record<string, unknown>): string => {
  const paths = (Array.isArray(data.paths) ? data.paths : []).filter((p) => str(p));
  return paths.length === 1 ? pathWords(paths[0]) : paths.length ? `${paths.length} files` : "Everything changed since your last commit";
};

/** Several links sent together: what they are from, and how many. */
const linksWords = (data: Record<string, unknown>): string => {
  const n = Array.isArray(data.links) ? data.links.length : 0;
  return [clip(str(data.title), 70), `${n} ${n === 1 ? "link" : "links"}`].filter(Boolean).join(" · ");
};

/** The path in a file link, as people read it. A name with a bare "%" in it ("100% done.txt") is no code to undo: it stays as it is. */
const filePathOf = (url: string): string => {
  const path = url.replace(/^file:\/\//, "");
  try { return decodeURIComponent(path); } catch { return path; }
};

/** One line saying what is being sent. */
export function summarize(intent: string, data: Record<string, unknown>): string {
  const title = str(data.title), url = str(data.url);
  switch (intent) {
    case "share.url": case "open.url": {
      if (url.startsWith("file:")) return clip(filePathOf(url), 90);
      let host = url;
      try { host = new URL(url).host || url; } catch { /* keep */ }
      // A long title gives way before the site does: where the link goes is what the person checks.
      return title && title !== host && host.length < 60 ? `${clip(title, 87 - host.length)} · ${host}` : clip(title && title !== host ? `${title} · ${host}` : host || url, 90);
    }
    case "open.file": case "show.file": return pathWords(data.path);
    case "open.table": return clip(str(data.name), 90);
    case "open.terminal": { const command = clip(str(data.command), 60), folder = pathWords(data.cwd, 87 - command.length); return [command, folder].filter(Boolean).join(" · "); }
    case "show.changes": return changesWords(data);
    case "open.links": return linksWords(data);
    case "share.file": return clip(str(data.name) || str(data.path), 90);
    case "create.task": return clip(title, 90);
    case "ask.agent": return clip(str(data.prompt), 90);
    default: return clip(title || str(data.text), 90);
  }
}

/** The whole address of a web link being opened, as the browser reads it: `summarize` names only the site. Null for anything else. */
export function linkAddress(intent: string, data: Record<string, unknown>): string | null {
  if (intent !== "open.url" || linkKind(data.url) !== "web") return null;
  try { return new URL(data.url as string).href; } catch { return null; }
}

// ---------------------------------------------------------------- what is being sent, and to which app

/** A moment as an event shows it. A date with no time ("2026-12-28") is a whole day here, not midnight somewhere else. */
function moment(v: unknown): { at: Date; allDay: boolean } | null {
  const day = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim()) : null;
  const at = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : typeof v === "number" || (typeof v === "string" && v.trim()) ? new Date(v as string | number) : null;
  return at && !Number.isNaN(at.getTime()) ? { at, allDay: !!day } : null;
}
const dayWords = (d: Date) => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
/** "Mon 28 Dec, 10:00 to 11:00", or "" when there is no start to say. */
export function eventWhen(start: unknown, end: unknown): string {
  const a = moment(start), b = moment(end);
  if (!a) return "";
  const sameDay = b && dayWords(a.at) === dayWords(b.at) && a.at.getFullYear() === b.at.getFullYear();
  const first = `${dayWords(a.at)}${a.allDay ? "" : `, ${clockTime(a.at.getTime())}`}`;
  if (!b || b.at <= a.at) return first;
  if (sameDay) return b.allDay ? first : `${first} to ${clockTime(b.at.getTime())}`;
  return `${first} to ${dayWords(b.at)}${b.allDay ? "" : `, ${clockTime(b.at.getTime())}`}`;
}

/** A picture as `share.file` carries it, ready for an image element; "" for any other file. Only the kinds an app's copy is drawn as. */
const pictureSent = (data: Record<string, unknown>): string => {
  const { mime, base64 } = data;
  return typeof mime === "string" && /^image\/(?:png|jpeg|webp)$/.test(mime) && typeof base64 === "string" && /^[A-Za-z0-9+/]+={0,2}$/.test(base64) ? `data:${mime};base64,${base64}` : "";
};

/** What the chooser shows of a send: its title, its address or its first lines, and what else goes with it. */
export interface SentPreview { title?: string; address?: string; lines?: PreviewLine[]; also?: string; /** A picture, as the small copy that is sent (`@mini/sdk/picture`). */ picture?: string }
export function sentPreview(intent: string, data: Record<string, unknown>): SentPreview {
  const raw = (v: unknown) => (typeof v === "string" ? v : "");
  const title = clip(str(data.title), 120);
  const words = (text: string, head: string): SentPreview => {
    const { lines, size } = readText(text, head);
    const same = lines.length === 1 && lines[0]?.text === head;
    return { ...(head && !same ? { title: head } : {}), ...(lines.length ? { lines } : {}), ...(size ? { also: size } : {}) };
  };
  switch (intent) {
    case "share.url": case "open.url": {
      const url = str(data.url), excerpt = raw(data.excerpt).trim();
      const web = linkKind(url) === "web";
      let address = url;
      try { if (web) address = new URL(url).href; } catch { /* as it came */ }
      // A file or mail link is named in full beside the sender already (`summarize`).
      return { ...(title && title !== address ? { title } : {}), ...(address && (web || intent === "share.url") ? { address } : {}), ...(excerpt ? { also: "With words from the page" } : {}) };
    }
    case "share.file": {
      const picture = pictureSent(data);
      if (picture) { const page = linkKind(data.url) === "web" ? summarize("open.url", { url: data.url }) : ""; return { title: title || summarize(intent, data), picture, ...(page ? { also: `From ${page}` } : {}) }; }
      return { title: summarize(intent, data) };
    }
    case "open.file": case "show.file": case "open.table": case "open.terminal": case "show.changes": case "open.links": return { title: summarize(intent, data) };
    case "create.task": return words(raw(data.notes), title);
    case "create.event": { const when = eventWhen(data.start, data.end); return { ...words(raw(data.notes), title), ...(when ? { also: when } : {}) }; }
    case "focus.start": return { title, ...(typeof data.minutes === "number" && data.minutes > 0 ? { also: `${Math.round(data.minutes)} minutes` } : {}) };
    case "ask.agent": {
      const names = (Array.isArray(data.attachments) ? data.attachments : []).map((a) => clip(str((a as { title?: unknown } | null)?.title) || "an attachment", 60));
      const also = names.length ? `With ${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}` : "";
      return { ...words(raw(data.prompt), ""), ...(also ? { also } : {}) };
    }
    default: return words(raw(data.text), title);
  }
}

/** What "Copy instead" copies: the text or the link itself. Null for a send that is neither. */
export function copyable(intent: string, data: Record<string, unknown>): { text: string; what: "text" | "link" } | null {
  if (intent === "share.url" || intent === "open.url") return typeof data.url === "string" && data.url ? { text: data.url, what: "link" } : null;
  if (intent === "share.text" || intent === "create.note") return typeof data.text === "string" && data.text ? { text: data.text, what: "text" } : null;
  return null;
}

/** The apps that match every word typed, in the order they had. */
export function filterHandlers<T extends IntentHandler>(handlers: readonly T[], q: string): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return handlers.filter((h) => { const hay = `${h.title} ${h.appName}`.toLowerCase(); return words.every((w) => hay.includes(w)); });
}

/** How often a handler must have been picked for this kind of thing to stand with the ones used often. */
const OFTEN = 2;
/**
 * The order the apps are offered in: the one used last for this kind of thing, then the ones used often for it on this device, then the
 * others in the host's order (by name). `known`: how many of them lead for having been used. One that needs a step first (`offered`)
 * comes after them all, however often it was used.
 */
export function ranked(all: readonly Offered[], last: string | undefined, used: Readonly<Record<string, number>> = {}): { handlers: Offered[]; known: number } {
  const handlers = all.filter((h) => !h.first);
  const uses = (h: IntentHandler) => (Object.hasOwn(used, h.id) ? used[h.id] ?? 0 : 0);
  const lead = handlers.filter((h) => h.id === last);
  const often = handlers.filter((h) => h.id !== last && uses(h) >= OFTEN).sort((a, b) => uses(b) - uses(a));
  return { handlers: [...lead, ...often, ...handlers.filter((h) => !lead.includes(h) && !often.includes(h)), ...all.filter((h) => h.first)], known: lead.length + often.length };
}

/** The digit of a ⌘-number shortcut (⌘1 … ⌘9), or null. */
export function pickIndex(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): number | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || !/^[1-9]$/.test(e.key)) return null;
  return Number(e.key) - 1;
}

// ---------------------------------------------------------------- handlers that cannot take it yet
/** Whether something a handler depends on is there: `not-yet` when the person can still make it so, `no` when it cannot be here at all. */
export type Fact = "yes" | "not-yet" | "no";
/** What the shell knows about this computer that a handler can depend on. */
export interface ReadyFacts {
  /** A phone is paired in Remote. */
  phonePaired: Fact;
  /** Files can share with a team: one is in front and Shared files (Labs) is on. */
  teamFiles?: Fact;
  /** Make an app from this (labs.makeapp) is on. */
  makeApp?: Fact;
}
/** A handler as it is offered. `first`: the one step it still needs, which its own view leads to with what was sent kept. */
export type Offered = IntentHandler & { first?: string };
/** Handlers that need something to be there first, and what the person would do about it. One line each. */
const NEEDS: readonly { appId: string; intents: readonly string[]; fact: keyof ReadyFacts; first: string }[] = [
  { appId: MINI.remote, intents: ["share.url", "share.text"], fact: "phonePaired", first: "Connect a phone first" },
  { appId: MINI.builder, intents: ["make.app"], fact: "makeApp", first: "" },
  { appId: MINI.files, intents: ["share.text"], fact: "teamFiles", first: "Choose a team first" },
];
const needOf = (h: IntentHandler) => NEEDS.find((n) => n.appId === h.appId && n.intents.includes(h.intent));
/** Whether any of `handlers` depends on a fact (or on this one), so the shell only asks when it matters. */
export const needsFacts = (handlers: readonly IntentHandler[], fact?: keyof ReadyFacts) => handlers.some((h) => { const n = needOf(h); return !!n && (!fact || n.fact === fact); });
/** `handlers` as they can be offered now: one whose need can still be met says what comes first, one whose need cannot be is left out. */
export const offered = (handlers: readonly IntentHandler[], facts: ReadyFacts): Offered[] => handlers.flatMap((h) => {
  const n = needOf(h), fact = (n && facts[n.fact]) || "yes";
  return fact === "no" ? [] : [n && fact === "not-yet" ? { ...h, first: n.first } : h];
});
