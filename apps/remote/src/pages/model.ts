// Pages of a person's own buttons: what is kept, how it is changed, and what a button's steps come to with the apps that are installed now.
// Pure, and no SDK: the worker reads the same pages for a paired phone. A page never holds a permission: a step that asks when it is
// pressed on its own asks here too (`stepAsks`, `stepConfirm`), and everything runs through the same command as Remote's other buttons.
import { coerceForm, initialValues, isObj, needsConfirm, runsAtOnce, schemaFields, type FormField } from "../model";
import type { RemoteActionSchema, RemoteAppDescriptor } from "../protocol";

export const PAGES_KEY = "remote.pages";
/** Remote's own action a paired phone reads the pages with. */
export const PAGES_ACTION = "remote.pages.list.v1";

export const MAX_PAGES = 12;
export const MAX_BUTTONS = 24;
export const MAX_STEPS = 8;
export const NAME_MAX = 40;
const INPUT_MAX = 16 * 1024;

/** The kit's eight colours (HOME_TONES), named here because the worker has no kit. */
export const TONES = ["blue", "green", "teal", "violet", "pink", "red", "orange", "amber"] as const;
export type Tone = (typeof TONES)[number];

export interface ActionStep {
  kind: "action";
  appId: string;
  actionId: string;
  /** What the action and its app were called when the step was made: shown when they are gone. */
  title: string;
  appName: string;
  input?: Record<string, unknown>;
  /** Fields to ask for at every press, by their form key. */
  ask?: string[];
}
export interface OpenStep { kind: "open"; appId: string; appName: string }
export type Step = ActionStep | OpenStep;

export interface PageButton { id: string; label: string; icon: string; tone: Tone; steps: Step[] }
export interface ButtonPage {
  id: string;
  name: string;
  icon: string;
  tone: Tone;
  /** The app that brings this page up when it is in front. */
  appId?: string;
  appName?: string;
  buttons: PageButton[];
}
/** `unread`: pages in the stored value that this version cannot read. They are written back as they are. */
export interface PagesDoc { pages: ButtonPage[]; unread?: unknown[] }

export const emptyDoc = (): PagesDoc => ({ pages: [] });

export function newId(prefix: string): string {
  const c = (globalThis as { crypto?: Crypto }).crypto;
  return `${prefix}_${c?.randomUUID ? c.randomUUID().replace(/-/g, "").slice(0, 12) : Math.random().toString(36).slice(2, 14)}`;
}

// ---------------------------------------------------------------- reading what is kept

const text = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/\s+/g, " ").trim()].slice(0, max).join("") : "");
const idOf = (v: unknown): string => (typeof v === "string" && /^[A-Za-z0-9._:-]{1,120}$/.test(v) ? v : "");
const toneOf = (v: unknown): Tone => (TONES as readonly unknown[]).includes(v) ? (v as Tone) : "blue";
const iconOf = (v: unknown, or: string): string => (typeof v === "string" && /^[a-z0-9-]{1,30}$/.test(v) ? v : or);

function readStep(v: unknown): Step | null {
  if (!isObj(v)) return null;
  const appId = idOf(v.appId), appName = text(v.appName, 60) || appId;
  if (!appId) return null;
  if (v.kind === "open") return { kind: "open", appId, appName };
  const actionId = idOf(v.actionId);
  if (v.kind !== "action" || !actionId) return null;
  const input = isObj(v.input) && Object.keys(v.input).length && JSON.stringify(v.input).length <= INPUT_MAX ? v.input : undefined;
  const ask = Array.isArray(v.ask) ? [...new Set(v.ask.filter((k): k is string => typeof k === "string" && !!k && k.length <= 200))].slice(0, 40) : [];
  return { kind: "action", appId, actionId, title: text(v.title, 120) || actionId, appName, ...(input ? { input } : {}), ...(ask.length ? { ask } : {}) };
}

function readButton(v: unknown): PageButton | null {
  if (!isObj(v) || !idOf(v.id) || !Array.isArray(v.steps)) return null;
  const steps = v.steps.map(readStep).filter((s): s is Step => !!s).slice(0, MAX_STEPS);
  // A step that cannot be read is not left out quietly: the button would do less than it says.
  if (!steps.length || steps.length !== Math.min(v.steps.length, MAX_STEPS)) return null;
  return { id: idOf(v.id), label: text(v.label, NAME_MAX) || stepTitle(steps[0]), icon: iconOf(v.icon, "zap"), tone: toneOf(v.tone), steps };
}

function readPage(v: unknown): ButtonPage | null {
  if (!isObj(v) || !idOf(v.id) || !Array.isArray(v.buttons)) return null;
  const buttons = v.buttons.map(readButton);
  if (buttons.some((b) => !b) || new Set(buttons.map((b) => b!.id)).size !== buttons.length) return null;
  const appId = idOf(v.appId);
  return {
    id: idOf(v.id), name: text(v.name, NAME_MAX) || "My buttons", icon: iconOf(v.icon, "grid"), tone: toneOf(v.tone),
    ...(appId ? { appId, appName: text(v.appName, 60) || appId } : {}),
    buttons: (buttons as PageButton[]).slice(0, MAX_BUTTONS),
  };
}

/** The pages that can be read. What cannot be stays in `unread`, so that a change never takes it away. */
export function readPages(raw: unknown): PagesDoc {
  if (!isObj(raw) || !Array.isArray(raw.pages)) return emptyDoc();
  const pages: ButtonPage[] = [], unread: unknown[] = [];
  for (const v of raw.pages) {
    const p = readPage(v);
    if (p && !pages.some((x) => x.id === p.id) && pages.length < MAX_PAGES) pages.push(p);
    else unread.push(v);
  }
  return { pages, ...(unread.length ? { unread } : {}) };
}

/** What to store. Throws when the stored value cannot be read at all, so nothing is written over it. */
export function pagesToStore(raw: unknown, next: PagesDoc): { v: 1; pages: unknown[] } {
  if (raw !== undefined && raw !== null && !(isObj(raw) && Array.isArray(raw.pages))) {
    throw new Error("Your button pages could not be read. Nothing was changed, and what was kept is still there. An update of Mini may bring them back.");
  }
  return { v: 1, pages: [...next.pages, ...(next.unread ?? [])] };
}

// ---------------------------------------------------------------- changes

export type Change = (doc: PagesDoc) => PagesDoc;

const full = (what: string): never => { throw new Error(what); };
const place = <T,>(list: readonly T[], at: number | undefined, item: T): T[] => {
  const i = Math.max(0, Math.min(at ?? list.length, list.length));
  return [...list.slice(0, i), item, ...list.slice(i)];
};
const GONE_PAGE = "That page is not there any more.", GONE_BUTTON = "That button is not there any more. It was deleted somewhere else.";
/** What a form changes was deleted in another Remote while it was open: said, so that the form stays with what was typed. */
const needs = (d: PagesDoc, pageId: string, buttonId?: string): void => {
  const page = d.pages.find((p) => p.id === pageId);
  if (!page) full(GONE_PAGE);
  else if (buttonId !== undefined && !page.buttons.some((b) => b.id === buttonId)) full(GONE_BUTTON);
};
const onPage = (id: string, fn: (p: ButtonPage) => ButtonPage): Change => (d) => ({ ...d, pages: d.pages.map((p) => (p.id === id ? fn(p) : p)) });

/** Adds a page, or puts a deleted one back. Its app then brings up this page and no other. */
export const addPage = (page: ButtonPage, at?: number): Change => (d) => {
  if (d.pages.some((p) => p.id === page.id)) return d;
  if (d.pages.length + (d.unread?.length ?? 0) >= MAX_PAGES) full(`You can have ${MAX_PAGES} pages. Delete one first.`);
  return untie(page)({ ...d, pages: place(d.pages, at, page) });
};
/** One page for one app: the newest choice wins, and the page that had the app keeps its buttons. */
const untie = (page: Pick<ButtonPage, "id" | "appId">): Change => (d) => (page.appId ? {
  ...d, pages: d.pages.map((p) => { if (p.id === page.id || p.appId !== page.appId) return p; const { appId: _a, appName: _n, ...rest } = p; return rest; }),
} : d);
export const editPage = (id: string, to: Pick<ButtonPage, "name" | "icon" | "tone" | "appId" | "appName">): Change => (d) => {
  needs(d, id);
  return untie({ id, appId: to.appId })(onPage(id, (p) => ({
    id: p.id, name: text(to.name, NAME_MAX) || p.name, icon: to.icon, tone: to.tone, ...(to.appId ? { appId: to.appId, appName: to.appName ?? to.appId } : {}), buttons: p.buttons,
  }))(d));
};
export const removePage = (id: string): Change => (d) => ({ ...d, pages: d.pages.filter((p) => p.id !== id) });
export const movePage = (id: string, to: number): Change => (d) => {
  const page = d.pages.find((p) => p.id === id);
  return page ? { ...d, pages: place(d.pages.filter((p) => p.id !== id), to, page) } : d;
};

export const addButton = (pageId: string, button: PageButton, at?: number): Change => (d) => {
  const page = d.pages.find((p) => p.id === pageId);
  if (!page) full(GONE_PAGE);
  if (page!.buttons.some((b) => b.id === button.id)) return d;
  if (page!.buttons.length >= MAX_BUTTONS) full(`A page holds ${MAX_BUTTONS} buttons. Put this one on another page.`);
  return onPage(pageId, (p) => ({ ...p, buttons: place(p.buttons, at, button) }))(d);
};
export const editButton = (pageId: string, button: PageButton): Change => (d) => {
  needs(d, pageId, button.id);
  return onPage(pageId, (p) => ({ ...p, buttons: p.buttons.map((b) => (b.id === button.id ? button : b)) }))(d);
};
export const removeButton = (pageId: string, id: string): Change => onPage(pageId, (p) => ({ ...p, buttons: p.buttons.filter((b) => b.id !== id) }));
export const moveButton = (pageId: string, id: string, to: number): Change => onPage(pageId, (p) => {
  const b = p.buttons.find((x) => x.id === id);
  return b ? { ...p, buttons: place(p.buttons.filter((x) => x.id !== id), to, b) } : p;
});
export const sendButton = (from: string, id: string, to: string): Change => (d) => {
  const b = d.pages.find((p) => p.id === from)?.buttons.find((x) => x.id === id);
  return !b || from === to ? d : removeButton(from, id)(addButton(to, b)(d));
};

export const copyName = (name: string, taken: readonly string[]): string => {
  const base = name.replace(/ \d+$/, "");
  for (let n = 2; ; n++) { const next = `${[...base].slice(0, NAME_MAX - 4).join("")} ${n}`; if (!taken.includes(next)) return next; }
};
export const copyButton = (b: PageButton): PageButton => ({ ...structuredClone(b), id: newId("b") });
/** A copy has its own name, and is not tied to an app: the first one is. */
export function copyPage(p: ButtonPage, taken: readonly string[]): ButtonPage {
  const { appId: _a, appName: _n, ...rest } = structuredClone(p);
  return { ...rest, id: newId("p"), name: copyName(p.name, taken), buttons: p.buttons.map(copyButton) };
}

// ---------------------------------------------------------------- which page is on show

/** `home`: the page picked by hand last. `now`: one picked since the app in front changed, which stays until it changes again. */
export interface Picked { home?: string | null; now?: { id: string; appId: string | null } | null }

/** The page to show: one picked for this app, then the page tied to the app in front, then the one picked last, then the first that belongs to no app. */
export function pageOnShow(doc: PagesDoc, appId: string | null, picked: Picked): ButtonPage | null {
  const by = (id: string | null | undefined) => (id ? doc.pages.find((p) => p.id === id) : undefined);
  return (picked.now && picked.now.appId === appId ? by(picked.now.id) : undefined)
    ?? tiedPage(doc, appId) ?? by(picked.home) ?? doc.pages.find((p) => !p.appId) ?? doc.pages[0] ?? null;
}
export const tiedPage = (doc: PagesDoc, appId: string | null | undefined): ButtonPage | null => (appId ? doc.pages.find((p) => p.appId === appId) ?? null : null);

// ---------------------------------------------------------------- a step, with the apps that are installed now

type Apps = readonly RemoteAppDescriptor[];
export const stepTitle = (s: Step): string => (s.kind === "open" ? `Open ${s.appName}` : s.title);

export type StepNow =
  | { ok: true; app: RemoteAppDescriptor; action?: RemoteActionSchema }
  /** `next`: the same action in its app under a newer id. */
  | { ok: false; why: string; next?: RemoteActionSchema };

const bare = (id: string) => id.replace(/\.v\d+$/i, "");

export function stepNow(s: Step, apps: Apps): StepNow {
  const app = apps.find((a) => a.id === s.appId);
  if (!app) return { ok: false, why: `${s.appName} is not in Mini any more, or it is turned off.` };
  if (s.kind === "open") return app.views.length ? { ok: true, app } : { ok: false, why: `${app.name} has nothing to open.` };
  const action = app.actions.find((a) => a.id === s.actionId);
  if (action) return { ok: true, app, action };
  const next = app.actions.find((a) => bare(a.id) === bare(s.actionId));
  return { ok: false, why: `${app.name} can no longer do “${s.title}”.`, ...(next ? { next } : {}) };
}

/** The first thing that keeps a button from working, or null. Nothing is said while the list of apps has not come. */
export function buttonProblem(b: PageButton, apps: Apps): string | null {
  if (!apps.length) return null;
  for (const s of b.steps) { const now = stepNow(s, apps); if (!now.ok) return now.why; }
  return null;
}

const at = (input: unknown, f: FormField): unknown => (f.path ?? [f.key]).reduce<unknown>((v, k) => (isObj(v) ? v[k] : undefined), input);

/** The filled-in input, without what the action no longer takes. */
export function stepInput(s: ActionStep, action: RemoteActionSchema): Record<string, unknown> {
  const props = isObj(action.input) && isObj(action.input.properties) ? action.input.properties : null;
  const input = s.input ?? {};
  return props ? Object.fromEntries(Object.entries(input).filter(([k]) => Object.hasOwn(props, k))) : input;
}

/**
 * The fields to ask for when it is pressed: the ones the person chose, required ones left empty, and ones whose kept value the action no
 * longer takes. An action that Remote would open a form for and that has nothing filled in asks for everything, as it does in the list.
 */
export function stepAsks(s: ActionStep, action: RemoteActionSchema): string[] {
  const fields = schemaFields(action.input), input = stepInput(s, action);
  if (!Object.keys(input).length && !s.ask?.length && !runsAtOnce(action)) {
    const need = fields.filter((f) => f.required);
    return (need.length ? need : fields).map((f) => f.key);
  }
  const values = initialValues(fields.map((f) => ({ ...f, default: undefined })), input);
  const checked = coerceForm(fields, values), wrong = checked.ok ? {} : checked.errors;
  return fields.filter((f) => s.ask?.includes(f.key) || Object.hasOwn(wrong, f.key) || (f.required && at(input, f) === undefined)).map((f) => f.key);
}

/** What it asks before it runs: the app's own question for its bar, or the one for what sends or deletes. */
export function stepConfirm(app: RemoteAppDescriptor, action: RemoteActionSchema): string | null {
  return needsConfirm(action, app.topbarActions.find((t) => t.action === action.id && t.confirm));
}

/** Two inputs as one, field by field in what is nested. `b` wins. */
export function joinInput(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(out[k]) ? joinInput(out[k] as Record<string, unknown>, v) : v;
  return out;
}

/** What is filled in, in a few words: "Text: Standup notes". */
export function stepSays(s: Step, apps: Apps): string {
  if (s.kind === "open") return s.appName;
  const now = stepNow(s, apps);
  if (!now.ok || !now.action) return s.appName;
  const action = now.action, asks = stepAsks(s, action), fields = schemaFields(action.input), input = stepInput(s, action);
  const said = fields.filter((f) => !asks.includes(f.key)).flatMap((f) => { const v = at(input, f); return v === undefined || v === "" ? [] : [`${f.title}: ${typeof v === "object" ? "filled in" : v === true ? "yes" : v === false ? "no" : String(v)}`]; });
  const askFor = fields.filter((f) => asks.includes(f.key)).map((f) => f.title.toLowerCase());
  return [now.app.name, ...said.slice(0, 2), ...(askFor.length ? [`asks for ${askFor.slice(0, 2).join(" and ")}${askFor.length > 2 ? " and more" : ""}`] : [])].join(" · ");
}

/** Whether a press opens something to answer first, so its button can say so. */
export function buttonAsks(b: PageButton, apps: Apps): boolean {
  return b.steps.some((s) => { if (s.kind === "open") return false; const now = stepNow(s, apps); return now.ok && !!now.action && (stepAsks(s, now.action).length > 0 || !!stepConfirm(now.app, now.action)); });
}

// ---------------------------------------------------------------- making a button

const ICON_WORDS: readonly (readonly [RegExp, string])[] = [
  [/^(search|find|look)\b/i, "search"], [/^(add|append) to\b/i, "plus"], [/\b(task|to-?dos?|chore)\b/i, "check"], [/\b(notes?|write)\b/i, "note"], [/\b(event|schedule|calendar|date)\b/i, "cal"], [/\b(ask|agent)\b/i, "agent"], [/\bchat\b/i, "chat"],
  [/\b(terminal|session)\b/i, "term"], [/\b(focus|timer|time)\b/i, "clock"], [/\b(stop|end)\b/i, "stop"], [/\bpause\b/i, "pause"], [/\b(delete|remove|trash|empty)\b/i, "trash"],
  [/\b(search|find|look)\b/i, "search"], [/\b(tab|page|site|browser|url)\b/i, "globe"], [/\bbookmark\b/i, "bookmark"], [/\bfolder\b/i, "folder"], [/\bfile\b/i, "doc"],
  [/\b(send|share|post)\b/i, "send"], [/\b(sync|refresh|update)\b/i, "sync"], [/\b(card|deck)\b/i, "layers"], [/\b(spending|bill|cost|money|buy|shopping)\b/i, "bag"],
  [/\b(record|voice|talk|listen)\b/i, "mic"], [/\b(play|start)\b/i, "play"], [/\b(add|new|create)\b/i, "plus"],
];
export const iconFor = (s: Step): string => (s.kind === "open" ? "popout" : ICON_WORDS.find(([re]) => re.test(s.title))?.[1] ?? "zap");

/** The same app always gets the same colour. */
export function toneFor(appId: string): Tone {
  let h = 0;
  for (const c of appId) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return TONES[h % TONES.length] ?? "blue";
}

export const actionStep = (app: RemoteAppDescriptor, a: RemoteActionSchema, input?: Record<string, unknown>): ActionStep =>
  ({ kind: "action", appId: app.id, actionId: a.id, title: a.title, appName: app.name, ...(input ? { input } : {}) });
export const openStep = (app: RemoteAppDescriptor): OpenStep => ({ kind: "open", appId: app.id, appName: app.name });
export const buttonOf = (steps: Step[], over: Partial<Omit<PageButton, "id" | "steps">> = {}): PageButton =>
  ({ id: newId("b"), label: text(stepTitle(steps[0]), NAME_MAX), icon: iconFor(steps[0]), tone: toneFor(steps[0].appId), ...over, steps });
export const pageOf = (name: string, over: Partial<Omit<ButtonPage, "id" | "name">> = {}): ButtonPage => ({ id: newId("p"), name, icon: "grid", tone: "blue", buttons: [], ...over });

// ---------------------------------------------------------------- what a phone or an agent reads

/** What the list answers. A program is told what the buttons are, not what the person typed into them. */
export function pagesAnswer(doc: PagesDoc, withInput: boolean): { pages: unknown[] } {
  if (withInput) return { pages: doc.pages };
  return { pages: doc.pages.map((p) => ({ ...p, buttons: p.buttons.map((b) => ({ ...b, steps: b.steps.map((s) => { if (s.kind === "open") return s; const { input: _i, ...rest } = s; return rest; }) })) })) };
}
