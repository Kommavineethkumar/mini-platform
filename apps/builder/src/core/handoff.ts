// Hand-offs between Builder, Canvas and Creative (docs/design/cross-app-flow.md, "Canvas, Creative and Builder"). One press
// opens another app with small view params under one key, `handoff`.
//
// Arriving: "Make an app from this" in Canvas or Creative opens Builder's Start screen with the prompt box filled in and a
// small "From Canvas: <name>" note. Nothing is made until the person presses Make it.
// Leaving: "Get feedback in a session" (a Review session in Creative, named for the app) and "Put on a board" (the app's name,
// the person's first ask, and its headings, buttons and fields, as a frame on Canvas). The app's code, its data and its other
// turns stay here.
import { readWorkBlueprint, readWorkScreen, type WorkBlueprint, type WorkScreen } from "@mini/sdk";
import { taskLink, type TaskLink } from "@mini/sdk/taskLink";
import { ASK_ID, MAX_ASK } from "@mini/types/appAsks";
import { cleanLines } from "@mini/types/teamStatus";
import type { Part } from "./app/changes";
import { readSketchReview, type SketchReviewRef } from "./reviewFollows";

export const HANDOFF_KEY = "handoff";
export const HANDOFF_V = 1;
/** A hand-off older than this is not offered: view params can come back with a restored layout long after the press. */
export const HANDOFF_MAX_AGE_MS = 10 * 60_000;
/** The hand-offs already offered, on this device, so a reload that brings the same view params back changes nothing. */
export const HANDOFF_SEEN_KEY = "mini.builder.handoffs.v1";
export const HANDOFF_SEEN_MAX = 20;

export const APP_ID = { canvas: "dev.mini.canvas", creative: "dev.mini.creative", builder: "dev.mini.builder" } as const;
export type AppKey = keyof typeof APP_ID;
export const APP_NAME: Record<AppKey, string> = { canvas: "Canvas", creative: "Creative", builder: "Builder" };

/** What Builder takes at most from another app. */
export const TAKE_LIMITS = { title: 120, prefill: 2000 } as const;
/** What Builder sends at most: Canvas takes 40 notes a group, Creative 120 characters of title; a sketch of the screen 40 parts of 60. */
export const SEND_LIMITS = { title: 120, about: 600, items: 40, screen: 40, part: 60 } as const;

const ID = /^[a-z0-9]{8,40}$/;
const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const line = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();
// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const lines = (s: string): string => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").replace(/\n{3,}/g, "\n\n").trim();
const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A new hand-off id: random, letters and digits only. */
export function handoffId(random: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 16; i++) out += Math.floor(random() * 36).toString(36);
  return out;
}

/** "Add to a task…": the app's name and the params that open it here again (`projectParam`). Nothing else of the app travels. */
export const toTask = (name: string, project: string): TaskLink => taskLink(name.trim() || "Untitled app", { view: "main", params: { project } });

// ------------------------------------------------------------------ arriving: a prompt from Canvas or Creative

/** View params that open the source again, as each app takes them; anything else is left out. */
export type Back =
  | { app: "canvas"; params: { go: string; board?: string } }
  | { app: "creative"; params: { session: string; title: string; kind: string } };

const GO = /^[a-z0-9]{1,16}:\d{1,9}(,[a-z0-9]{1,16}:\d{1,9}){0,23}$/;
const BOARD = /^[A-Za-z0-9._-]{1,64}$/;
const SESSION = /^[a-z0-9][a-z0-9._-]{0,60}$/;
const KINDS = ["meeting", "brainstorm", "build", "review"];

export function readBack(from: AppKey, v: unknown): Back | undefined {
  const b = rec(v);
  if (!b) return undefined;
  if (from === "canvas" && typeof b.go === "string" && GO.test(b.go) && (b.board === undefined || (typeof b.board === "string" && BOARD.test(b.board)))) {
    return { app: "canvas", params: { go: b.go, ...(typeof b.board === "string" ? { board: b.board } : {}) } };
  }
  if (from === "creative" && typeof b.session === "string" && SESSION.test(b.session) && typeof b.title === "string" && typeof b.kind === "string" && KINDS.includes(b.kind)) {
    return { app: "creative", params: { session: b.session, title: cut(line(b.title), TAKE_LIMITS.title) || "Session", kind: b.kind } };
  }
  return undefined;
}

export interface PromptArrival {
  id: string; from: AppKey; title: string; prefill: string;
  /** Make an app from a sketch (Trail, Labs; core/arrivedSketch.ts): the parts of a screen drawn on a board, in page order. */
  screen?: WorkScreen;
  /** The review follows the sketch into the app (Trail, Labs; core/reviewFollows.ts): the Creative review the sketch had. */
  review?: SketchReviewRef;
  /** Structured workflow or session blueprint from Canvas or Creative (read strictly; malformed is ignored). */
  blueprint?: WorkBlueprint;
  back?: Back;
}
export type Read<T> = { ok: true; value: T } | { ok: false; reason: string } | null;

/**
 * A prompt another app asks Builder to offer, read from view params: null when they carry no hand-off, a refusal in words when
 * one is there but cannot be used, else what goes in the prompt box and the note beside it. With `screen` (Builder's Trail lab
 * on), a Canvas hand-off's `screen` is read too (`readWorkScreen`: a part that cannot be read is left out); a bad or empty one
 * is no screen, never a refusal.
 */
export function readPromptArrival(params: unknown, now: number, o: { screen?: boolean } = {}): Read<PromptArrival> {
  const p = rec(params);
  if (!p || !(HANDOFF_KEY in p)) return null;
  const h = rec(p[HANDOFF_KEY]);
  const from = h && (h.from === "canvas" || h.from === "creative") ? h.from : null;
  const refuse = (why: string): Read<PromptArrival> => ({ ok: false, reason: `${why} Try again from ${from ? APP_NAME[from] : "the other app"}.` });
  if (!h || !from || h.v !== HANDOFF_V || typeof h.id !== "string" || !ID.test(h.id)) return refuse("Builder could not read what was sent.");
  if (typeof h.at !== "number" || !Number.isFinite(h.at) || Math.abs(now - h.at) > HANDOFF_MAX_AGE_MS) return refuse("That was sent a while ago, so Builder did not fill it in.");
  const title = typeof h.title === "string" ? cut(line(h.title), TAKE_LIMITS.title) : "";
  if (!title || typeof h.prefill !== "string") return refuse("Builder could not read what was sent.");
  if (h.prefill.length > TAKE_LIMITS.prefill) return refuse(`Builder takes at most ${TAKE_LIMITS.prefill} characters to start an app.`);
  const prefill = lines(h.prefill);
  if (!prefill) return refuse("Builder could not read what was sent.");
  const back = readBack(from, h.back);
  const screen = o.screen && from === "canvas" ? readWorkScreen(h.screen) : null;
  // Only with a sketch: the key of the review it had in Creative, read strictly (anything else is no review, never a refusal).
  const review = screen && h.review !== undefined ? readSketchReview(h.review) : null;
  // Structured blueprint from Canvas flowcharts or Creative sessions (read strictly; malformed is ignored, never a refusal).
  const blueprint = h.blueprint !== undefined ? readWorkBlueprint(h.blueprint) : null;
  return { ok: true, value: { id: h.id, from, title, prefill, ...(screen ? { screen } : {}), ...(review ? { review } : {}), ...(blueprint ? { blueprint } : {}), ...(back ? { back } : {}) } };
}

/** `{ project }` in the view params: one of the person's apps to open (the way back from a board or a session). */
const PROJECT = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;
export function projectParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.project === "string" && PROJECT.test(p.project) ? p.project : null;
}

/** `{ nameProject }` in the view params: one of the person's apps whose name and icon they want to change (its row in Mini's sidebar). */
export function nameProjectParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.nameProject === "string" && PROJECT.test(p.nameProject) ? p.nameProject : null;
}

/** `{ nameApp }` in the view params: an installed app, by its id in Mini, whose name and icon the person wants to change. */
const INSTALLED = /^[a-z0-9][a-z0-9.-]{2,99}$/;
export function nameAppParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.nameApp === "string" && INSTALLED.test(p.nameApp) ? p.nameApp : null;
}

/** `thenShare` beside `nameApp`: Mini's Share window sent the person here, since the name is taken where the app was going. */
export const thenShareParam = (params: unknown): boolean => rec(params)?.thenShare === "yes";

/** `{ teamApp }` in the view params: an app shown to the team while it is being made, by the key of its card (core/teamApps.ts), from Mini's page of the apps this team made. */
const TEAM_APP = /^app~[A-Za-z0-9_-]{1,80}~[A-Za-z0-9_-]{1,80}$/;
export function teamAppParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.teamApp === "string" && TEAM_APP.test(p.teamApp) ? p.teamApp : null;
}

/** `{ changeApp }` in the view params: an installed app, by its id in Mini, that the person wants to go on building. */
export function changeAppParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.changeApp === "string" && INSTALLED.test(p.changeApp) ? p.changeApp : null;
}

/** `{ changeApp, words, once, ask }` in the view params: Mini's list of what people ask of an app (ui/shell/src/frame/AppAsksDialog.tsx). The words go into that app's box one time, to be read and changed before they are sent; a view that is opened again brings the same `once`. `ask`: which ask it is, among the team's. */
export function changeWordsParam(params: unknown): { words: string; once: string; ask?: string } | null {
  const p = rec(params), words = p && typeof p.words === "string" ? cleanLines(p.words, MAX_ASK) : "";
  return p && changeAppParam(p) && words && typeof p.once === "string" && ID.test(p.once) ? { words, once: p.once, ...(typeof p.ask === "string" && ASK_ID.test(p.ask) ? { ask: p.ask } : {}) } : null;
}

/** `{ fixVibe: "org.you.stock", once }` in the view params: the app that the vibe check found something in, to put it right one time. A view that is opened again brings the same `once`. */
export function fixVibeParam(params: unknown): { app: string; once: string } | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && typeof p.fixVibe === "string" && INSTALLED.test(p.fixVibe) && typeof p.once === "string" && ID.test(p.once) ? { app: p.fixVibe, once: p.once } : null;
}

/** The intent that an app with shared records sends when the person wants something changed in it (sdk/js/src/teamBar.ts). */
export const SUGGEST_INTENT = "builder.suggest";
/** The app that sent it, in the word of Mini, which delivers it: what the app itself wrote is not read. */
export function suggestParam(params: unknown): string | null {
  const p = rec(params);
  return p && !(HANDOFF_KEY in p) && p.intent === SUGGEST_INTENT && typeof p.from === "string" && INSTALLED.test(p.from) ? p.from : null;
}

/** `{ start: true }` in the view params: a new view of Builder that opens on Start. */
export const startParam = (params: unknown): boolean => { const p = rec(params); return !!p && !(HANDOFF_KEY in p) && p.start === true; };
/** `{ start: true, for: "agent-setup" }`, from the Agent's Setups: Start with Builder's own words for such an app in the box. Nothing is made until the person asks. */
export const setupStartParam = (params: unknown): boolean => startParam(params) && rec(params)?.for === "agent-setup";

export type MakerKindParam = "addon" | "theme" | "widget" | "agentsetup" | "boardkit";
export interface MakerStart {
  kind: MakerKindParam;
  app?: string;
  point?: string;
  theme?: string;
}
const MAKER_KINDS: readonly MakerKindParam[] = ["addon", "theme", "widget", "agentsetup", "boardkit"];
const POINT_ID = /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)+$/;
const THEME_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

/**
 * Deep link into a specific Builder guided maker:
 * `{ start: "theme", theme?: id }`, `{ start: "addon", app?, point? }`, `{ start: "agentsetup" }`, `{ start: "widget" }`,
 * or `{ start: true, for: "addon" | "theme" | "widget" | "agentsetup" | "boardkit", ... }`.
 */
export function makerStartParam(params: unknown): MakerStart | null {
  const p = rec(params);
  if (!p || HANDOFF_KEY in p) return null;
  const raw = typeof p.start === "string" ? p.start : p.start === true && typeof p.for === "string" ? p.for : "";
  if (!(MAKER_KINDS as readonly string[]).includes(raw)) return null;
  const kind = raw as MakerKindParam;
  const app = typeof p.app === "string" && INSTALLED.test(p.app) ? p.app : undefined;
  const point = typeof p.point === "string" && POINT_ID.test(p.point) ? p.point : undefined;
  const theme = typeof p.theme === "string" && THEME_ID.test(p.theme) ? p.theme : undefined;
  return { kind, ...(app ? { app } : {}), ...(point ? { point } : {}), ...(theme ? { theme } : {}) };
}

/** The id of a ready-made app, a personal starter (`ownEntry`), or an organisation starter (`teamEntry`). */
const READY_ID = /^(?:[a-z]{2,20}|(?:own|team):[\w-]{1,60}:\d{1,16})$/;
/** `{ ready: "stock" }` or `{ ready: true }` in the view params: the list of ready-made apps, on one of them or on all. It opens and makes nothing. */
export const readyParam = (params: unknown): string | true | null => {
  const p = rec(params);
  if (!p || HANDOFF_KEY in p) return null;
  return p.ready === true ? true : typeof p.ready === "string" && READY_ID.test(p.ready) ? p.ready : null;
};

/** The ids of hand-offs already offered, as stored: well-formed ids only, the newest last, at most HANDOFF_SEEN_MAX. */
export function readSeen(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.filter((s): s is string => typeof s === "string" && ID.test(s)).slice(-HANDOFF_SEEN_MAX) : [];
}
export const addSeen = (seen: readonly string[], id: string): string[] => [...seen.filter((s) => s !== id), id].slice(-HANDOFF_SEEN_MAX);

// ------------------------------------------------------------------ leaving: to a session or a board

/** What of the open app goes: its name, the person's own first ask, its parts, and the way back to it. */
export interface AppSummary { name: string; ask: string; parts: readonly Part[]; project?: string }

export interface ToCreative {
  handoff: { v: 1; id: string; at: number; from: "builder"; title: string; kind: "review"; cards: string[]; screen?: WorkScreen; back?: { project: string } };
}
export interface ToCanvas {
  handoff: {
    v: 1; id: string; at: number; from: "builder"; title: string; about?: string; groups: { title: string; items: string[] }[];
    screen?: WorkScreen; back?: { project: string };
  };
}

const nameOf = (a: Pick<AppSummary, "name">) => cut(line(a.name), SEND_LIMITS.title - "Review: ".length) || "Untitled app";
const backOf = (a: AppSummary) => (a.project && PROJECT.test(a.project) ? { back: { project: a.project } } : {});

/**
 * "Get feedback in a session": a Review session named for the app, with no cards; people add what they think there. With
 * `sketch` (Builder's Trail lab on) it also carries `screen`, the app's parts in page order as Put on a board sends them, so a
 * Creative with its own lab on can show the session a small sketch of the app (docs/design/trail.md "The screen in the
 * session"). `outline` and `trail`, added after, stay the last keys.
 */
export function toCreative(a: AppSummary, id: string, at: number, o: { sketch?: boolean } = {}): ToCreative {
  const screen = o.sketch ? screenOf(a) : [];
  return { handoff: { v: 1, id, at, from: "builder", title: `Review: ${nameOf(a)}`, kind: "review", cards: [], ...(screen.length ? { screen } : {}), ...backOf(a) } };
}

const GROUPS: { kind: Part["kind"]; title: string }[] = [
  { kind: "heading", title: "Headings" },
  { kind: "button", title: "Buttons" },
  { kind: "field", title: "Fields" },
];

/** What "Put on a board" shows of the app: its name and the headings, buttons and fields it has (keeping the board in step). */
export function canvasOutline(a: Pick<AppSummary, "name" | "parts">): { title: string; groups: { title: string; items: string[] }[] } {
  const groups = GROUPS.map((g) => ({ title: g.title, items: a.parts.filter((p) => p.kind === g.kind).map((p) => p.text).slice(0, SEND_LIMITS.items) }))
    .filter((g) => g.items.length > 0);
  return { title: nameOf(a), groups };
}

/**
 * A sketch of the screen (Trail, Labs; docs/design/trail.md "A sketch of the screen"): the app's parts in page order, each its
 * kind and its words, at most 40 of 60 characters. Words only: no code, ids or data. Empty when the app has none.
 */
export function screenOf(a: Pick<AppSummary, "parts">): WorkScreen {
  return a.parts.flatMap((p) => { const t = cut(line(p.text), SEND_LIMITS.part); return t ? [{ k: p.kind, t }] : []; }).slice(0, SEND_LIMITS.screen);
}

/**
 * "Put on a board": the app's name as the title, the person's first ask under it, and a frame each for its headings, buttons
 * and fields (those it has), a sticky note per part in the order they appear. With `sketch` (Builder's Trail lab on) it also
 * carries `screen`, the same parts in page order, so a Canvas with its own lab on can draw them as a sketch of the screen; the
 * groups stay, for a Canvas that does not. `trail`, added after, stays the last key.
 */
export function toCanvas(a: AppSummary, id: string, at: number, o: { sketch?: boolean } = {}): ToCanvas {
  const { title, groups } = canvasOutline(a);
  const about = cut(lines(a.ask), SEND_LIMITS.about);
  const screen = o.sketch ? screenOf(a) : [];
  return {
    handoff: {
      v: 1, id, at, from: "builder", title, ...(about ? { about } : {}),
      groups: groups.length ? groups : [{ title: "Headings and buttons", items: [] }], ...(screen.length ? { screen } : {}), ...backOf(a),
    },
  };
}

// ------------------------------------------------------------------ opening the other app

export interface SendHost {
  request(method: string, path: string): Promise<unknown>;
  openView(o: { app: string; view: string; params: Record<string, unknown> }): void;
}
export type Sent = { ok: true } | { ok: false; message: string };
export const APPS_PATH = "/api/v1/apps?context=current";
export const notInstalled = (to: AppKey) => `${APP_NAME[to]} is not installed here. Install it from the Library, then try again.`;
export const turnedOff = (to: AppKey) => `${APP_NAME[to]} is turned off. Turn it on in the Library, then try again.`;

/**
 * Open `to` with these params. The shell does not say whether an open worked (a refused one shows the shell's own notice), so
 * the installed apps are asked first and a missing or switched-off app is said in plain words. When the list cannot be read
 * the view is opened anyway.
 */
export async function sendTo(to: AppKey, params: Record<string, unknown>, host: SendHost): Promise<Sent> {
  try {
    const apps = await host.request("GET", APPS_PATH).catch(() => null);
    if (Array.isArray(apps)) {
      const app = apps.find((x) => rec(x)?.id === APP_ID[to]) as { enabled?: unknown } | undefined;
      if (!app) return { ok: false, message: notInstalled(to) };
      if (app.enabled === false) return { ok: false, message: turnedOff(to) };
    }
    host.openView({ app: APP_ID[to], view: "main", params });
    return { ok: true };
  } catch (e) {
    return { ok: false, message: `${APP_NAME[to]} could not be opened: ${e instanceof Error ? e.message : String(e)}` };
  }
}
