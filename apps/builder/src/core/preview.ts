// The sandboxed preview: a document for an `<iframe sandbox="allow-scripts" srcdoc=…>`. Opaque origin, no network, no access to the real
// `mini`: the person's code talks to the pretend SDK of previewRuntime.ts. An html app (`draft.app`) is previewed as its own page
// instead, by `buildAppDoc` (build plan §1.9).
import type { Home } from "@mini/types/homeBoot";
import { deriveCaps } from "./app/permissions";
import { daysSource, ownDate, ownDays } from "./app/days";
import { hasFiles } from "./app/files";
import { readTables } from "./app/records";
import { languageBoot, pageLanguage, wordsFor } from "./app/language";
import { translate } from "./app/words";
import { PREVIEW_ASK_MESSAGE, PREVIEW_ASK_WAIT_MS, PREVIEW_FETCH_MESSAGE, PREVIEW_SAMPLE_NOTE, type PreviewReachConfig, previewReach, SLOW_ASK_MESSAGE, SLOW_FETCH_MESSAGE, SMOKE_ASK_MESSAGE, SMOKE_FETCH_MESSAGE } from "./app/reach";
import { jobPageScripts } from "./app/jobs";
import { readSamples } from "./app/samples";
import { callIdOk, callSamples } from "./app/siteCalls";
import { webIdOk, webSamples } from "./app/webData";
import { lockPage } from "./app/lockPage";
import { bootRealUse } from "./app/realPreview";
import { toolPageScripts } from "./app/tools";
import { appBootSource } from "./app/runtime";
import { SAMPLES_KEY, samplesAtStartSource } from "./app/sampleRecords";
import { runnableScript, sanitize } from "./app/sanitize";
import { scriptText, surfacesOf } from "./app/surfaces";
import { bootTour, tourKit, type TourConfig } from "./app/tour";
import { calledUses } from "./app/uses";
import { blueprint, partsOf } from "./blueprints";
import { appCapabilities, draftToManifest } from "./generate";
import { bootPointer } from "./point";
import { HAND_ATTR, MARK_ATTR, markSource, paletteOf, SOURCE_ATTR } from "./hand";
import { bootHand } from "./handFrame";
import { bootWatch } from "./watchWork";
import { bootPointAt, findParts, partWords, readPointAt } from "./pointAt";
import { bootSpots, MAX_SPOTS } from "./teamSpots";
import { bootTogether } from "./teamTry";
import { bootWhere, MAX_MARKS, MAX_STOPS } from "./whereChanged";
import { bootTest, TEXT_VARS, type TestFrameConfig } from "./testFrame";
import { bootWords, MAX_WORDS } from "./words";
import { bootLook } from "./look";
import { bootShots, bootViews, MAX_SCREEN_NAME, MAX_SCREENS, screenTabs } from "./screens";
import { createPreviewRuntime, type PreviewConfig, type PreviewEnv } from "./previewRuntime";
import type { AppDraft, Draft } from "./types";
import preactSrc from "../../node_modules/preact/dist/preact.min.umd.js?raw";
import hooksSrc from "../../node_modules/preact/hooks/dist/hooks.umd.js?raw";
import { usesActions } from "./app/crossApp";
import { appKitStyle, blocksFor } from "./app/kit";
import { bootEmptyDays, EMPTY_DAYS_CSS } from "./app/emptyDays";
import { bootTextRoom, pageByText, sizesByText } from "./app/textRoom";
import tokensCss from "../../node_modules/@mini/kit/src/tokens.css?raw";

export interface PreviewOptions {
  theme: "light" | "dark";
  /** Pretend answer of every net.fetch. */
  endpointUp: boolean;
  /** Pretend storage.kv at start (the preview's "sample data"). */
  kv?: Record<string, unknown>;
  workspace?: string;
}

/** Everything the iframe needs to behave like the installed app, taken from the draft. */
export function previewConfig(d: Draft, o: PreviewOptions): PreviewConfig {
  if (d.app) return appPreviewConfig(d, d.app, o);
  const m = draftToManifest(d) as { actions?: { id: string; handler: "worker" | "ui" }[] };
  const fs = d.capabilities.find((c) => c.id === "host.fs");
  const net = d.capabilities.find((c) => c.id === "net.fetch");
  return {
    app: { id: d.id, version: d.version },
    theme: o.theme,
    context: { workspace: o.workspace || "local:preview" },
    caps: d.capabilities.map((c) => c.id),
    hosts: net?.hosts ?? [],
    fsMode: fs?.mode === "rw" ? "rw" : "r",
    kv: o.kv ?? {},
    endpointUp: o.endpointUp,
    externalActions: d.visual?.blocks.flatMap(b => b.action ? [b.action] : []) ?? [],
    handlers: Object.fromEntries((m.actions ?? []).map((a) => [a.id, a.handler])),
    viewCode: d.surfaces.includes("main") ? d.files.view : "",
    workerCode: d.files.worker,
  };
}

/**
 * An html app has no worker, view or blueprint actions: the config carries its page (`appHtml`) and the capabilities derived
 * from it, the same ones its manifest asks for (generate.ts `appCapabilities`). The blueprint's files and `d.visual` are not read.
 */
function appPreviewConfig(d: Draft, app: AppDraft, o: PreviewOptions): PreviewConfig {
  const caps = appCapabilities(app);
  return {
    app: { id: d.id, version: d.version },
    theme: o.theme,
    context: { workspace: o.workspace || "local:preview" },
    caps: caps.map((c) => c.id),
    hosts: caps.find((c) => c.id === "net.fetch")?.hosts ?? [],
    fsMode: "r",
    kv: o.kv ?? {},
    endpointUp: o.endpointUp,
    externalActions: [],
    handlers: {},
    viewCode: "",
    workerCode: "",
    appHtml: app.html,
  };
}

/** The preview's CSP has no `font-src`, so the kit's @font-face rules could only be blocked (a console error per face on every open). */
const previewTokens = tokensCss.replace(/@font-face\s*\{[^}]*\}/g, "");

/** Mini's own look for an app's page, before the app's own styles: its colours and sizes, and the kit. */
export const pageLook = (page: string, icon?: string): string => `<style>${inStyle(previewTokens)}</style>\n${appKitStyle(page, icon)}`;

/** No network, no frames, no forms: the same for both kinds of preview. */
const CSP_META = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'">`;

/** The same for an app that shows documents: their reader works in a worker, which is started from text and has no network either. */
const CSP_DOCUMENTS = CSP_META.replace("; base-uri", "; worker-src blob:; base-uri");

/** Text that is safe inside a `<script>` or `<style>` element. */
const inScript = (s: string) => s.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
const inStyle = (s: string) => s.replace(/<\/(style)/gi, "<\\/$1");
const asJson = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

export function buildPreviewDoc(d: Draft, o: PreviewOptions, channel = ""): string {
  return buildFixtureDoc(previewConfig(d, o), channel, d.files.styles);
}

/** Serialized into srcdoc alongside the runtime. Draft source is assigned as script text inside that document. */
function bootPreview(createRuntime: typeof createPreviewRuntime, channel: string) {
  const post = (message: Record<string, unknown>) => parent.postMessage({ miniPreview: 1, channel, payload: JSON.stringify(message) }, "*");
  const execute = (body: string, scope: Record<string, unknown>) => {
    let executeSource: ((...args: unknown[]) => unknown) | undefined;
    const script = document.createElement("script");
    // Setting text after HTML parsing preserves JS strings, comments and even literal closing tags.
    script.textContent = `window.__miniPreviewSource(function(${Object.keys(scope).join(",")}) {\n${body}\n});`;
    Object.assign(window, { __miniPreviewSource: (source: typeof executeSource) => { executeSource = source; } });
    try {
      document.body.append(script);
    } finally {
      script.remove();
      Reflect.deleteProperty(window, "__miniPreviewSource");
    }
    if (!executeSource) throw new SyntaxError("The preview script could not be loaded.");
    return executeSource(...Object.values(scope));
  };
  const cfg: PreviewConfig = JSON.parse(document.getElementById("cfg")?.textContent ?? "");
  const { preact, preactHooks: hooks } = window as Window & { preact?: PreviewEnv["globals"]["preact"]; preactHooks?: PreviewEnv["globals"]["hooks"] };
  createRuntime(cfg, {
    post, document, globals: { preact, hooks },
    onMessage: (fn) => addEventListener("message", (event) => {
      if (event.source === parent && event.data?.channel === channel) fn(event.data);
    }),
  }, execute);
  addEventListener("error", (e) => post({ type: "error", where: "view", message: String(e.message || e.error) }));
  addEventListener("unhandledrejection", (e) => post({ type: "error", where: "view", message: String(e.reason?.message || e.reason) }));
}

export function buildFixtureDoc(cfg: PreviewConfig, channel: string, styles = ""): string {
  const theme = cfg.theme === "dark" ? "dark" : "light";
  return [
    "<!doctype html>",
    `<html lang="en" class="${theme === "dark" ? "dark" : ""}" data-theme="${theme}">`,
    '<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
    CSP_META,
    `<style>${inStyle(previewTokens)}</style>`,
    `<style>${inStyle(styles)}</style>`,
    "</head>",
    '<body class="mini-root"><div id="app"></div>',
    `<script type="application/json" id="cfg">${asJson(cfg)}</script>`,
    `<script>${inScript(preactSrc)}</script>`,
    `<script>${inScript(hooksSrc)}</script>`,
    `<script>(${inScript(bootPreview.toString())})(${inScript(createPreviewRuntime.toString())}, ${asJson(channel)});</script>`,
    "</body></html>",
  ].join("\n");
}

/**
 * The preview iframe's sandbox. An html app may use `alert` / `confirm` / `prompt`, so it also gets `allow-modals`, and it may
 * save a file it made itself (a Blob behind `a[download]`), so it gets `allow-downloads` as the installed frame does. It also has
 * `allow-forms`, as the installed frame does: without it the browser drops a form's submit before the app hears it, so Save and
 * Enter do nothing here. Nothing lets it send, navigate, open a window or reach the network: the CSP below still has
 * `default-src 'none'` and `form-action 'none'`.
 */
export const previewSandbox = (d: Pick<Draft, "app">): string => (d.app ? "allow-scripts allow-forms allow-modals allow-downloads" : "allow-scripts");

export interface AppPreviewOptions {
  theme: "light" | "dark";
  /** The app's icon as a data: address (appIcon.ts `drawnUrl`), which a page with an `.app-mark` shows beside its name. */
  icon?: string;
  /** What localStorage holds at start, keyed as the app names it (the "With sample data" fixture). Absent: empty. */
  kv?: Record<string, unknown>;
  /**
   * Source of a function `(window, store)` run right after the runtime boots, with the in-frame store the app saves into
   * (`__mb.memory(kv)`, which has `dump()`). The smoke run (§1.10) uses it; the preview leaves it out.
   */
  smoke?: string;
  /** With `smoke`: how things are for the person who opens it (app/clear.ts). "slow": what the app asks of a website or the AI model waits,
   *  then fails with the words a person gets. "look": its shared records are there to look at only. */
  as?: "slow" | "look";
  /** Point at your app (Labs `labsPointAt`): add the pointer that outlines, pins and glows what the person points at (point.ts). */
  point?: boolean;
  /** With `point`: a picked part can be changed there by hand (Click to edit, handFrame.ts). */
  hand?: boolean;
  /** Change the words (Labs `labsWords`): add the editor that lets the person type over the app's text (words.ts). */
  words?: boolean;
  /** Quick style (Labs `labsLook`): add the listener that shows a new accent or typeface on the live app at once (look.ts). */
  look?: boolean;
  /** Show where it changed (Labs `labsWhereChanged`): add the script that notes the app's parts and walks through what changed (whereChanged.ts). */
  where?: boolean;
  /** A teammate's app: add the numbered marks on the parts that people commented on (teamSpots.ts). */
  spots?: boolean;
  /** A teammate's app that is tried together: its records are the ones that everyone who tries it adds to, by way of Builder (teamTry.ts). */
  together?: { id: string; name: string };
  /** Tell Builder what the app holds each time it saves, once the person has pressed or typed something in it, so a changed app opens with
   *  what they put in while trying it (ui/usePreview.ts). Not for an app that is tried together, whose records are everyone's. */
  tried?: boolean;
  /** Watch it work (Labs `labsWatchWork`): add the script that shows where a change is landing while it is written (watchWork.ts). */
  watch?: boolean;
  /** Point at the part (Trail, Labs `labsTrail`): add the overlay that outlines the part a note is about (pointAt.ts). */
  pointAt?: boolean;
  /** The tour for new people: add the script that shows the maker's steps in the app, and says what a step can point at (app/tour.ts). */
  tour?: TourConfig;
  /** Test and fix: add the script that measures a copy, or rings a part in one that is looked at (testFrame.ts). */
  test?: Pick<TestFrameConfig, "run" | "smooth">;
  /** The app's screens (screens.ts): add the script that says which screens there are and opens one when Builder asks. */
  views?: boolean;
  /** A copy out of sight that sends back a picture of each screen (screens.ts, ui/ScreenPictures.tsx). "first": the first screen
   *  is all that is wanted, of an app that draws at once (ui/readyPictures.ts). */
  shots?: boolean | "first";
  /**
   * Builder answers the app's `mini.ask` over the preview channel with its own model (app/reach.ts `previewAsker`). Absent,
   * and always in the smoke run: `mini.ask` rejects with a plain message, as `mini.fetch` always does here.
   */
  answers?: boolean;
  /**
   * Your own data in the preview (Labs, app/realPreview.ts): `mini.use` is answered by Builder over the preview channel, and the page is
   * locked first (app/lockPage.ts). `answers` is off then, so nothing the page holds is put to a model. Never in the smoke run.
   */
  real?: boolean;
  /** Builder hands the page Mini's script that shows a PDF or an Office file when one is opened (ui/documents.ts), as Mini does for an
   *  installed app. Not for a page with the person's own data, where only the scripts it began with may run. */
  documents?: boolean;
  /** Builder says beside the app that other apps' data is a sample, so the page does not say it too. */
  noted?: boolean;
  /** Settings, General, Text size, as a multiple of the usual size (app/textRoom.ts). An installed app hears it from Mini. */
  textScale?: number;
  /** Settings, General, Motion, as it comes out with the computer's own setting (app/calm.ts). An installed app hears it from Mini. */
  motion?: "full" | "reduced";
}

/** How long a copy waits before its first picture, for an app that reads what it kept, and after opening each screen. */
const SHOT_SETTLE_MS = 350;
const SHOT_WAIT_MS = 120;

/** The most of what was put in while trying an app that Builder carries over to the next version, as JSON. */
export const TRIED_CHARS = 5_000_000;

/** How long an app that is tried together waits for the records before it starts without. */
const TOGETHER_WAIT_MS = 4000;

/** What the preview reports (as an `app-error`) when it stops showing an app's dialogs. */
export const DIALOG_LOOP_MESSAGE = "The app kept opening dialogs without a click in between, so the preview stopped showing them.";

/** The sample answers the page brings, and rows for each website's data it reads (app/webData.ts). */
function previewSamples(page: string) {
  const { samples } = readSamples(page);
  return [...samples.filter((s) => !webIdOk(s.of) && !callIdOk(s.of)), ...webSamples(page, samples, new Date()), ...callSamples(page, samples)];
}

/**
 * The preview document of an html app: the app's own page (sanitised again, which changes nothing on a clean source) with the
 * preview CSP, the kit's tokens before the app's styles, the runtime (`appBootSource`) over an in-frame store, and its script
 * run through `__mb.start` so errors point at lines of `html` (as stored, it is already clean, so sanitising keeps its lines). It
 * does not use previewRuntime: the app talks to no pretend SDK.
 */
export function buildAppDoc(html: string, o: AppPreviewOptions, channel = ""): string {
  const page = sanitize(html).html;
  const real = Boolean(o.real) && !o.smoke;
  const derived = deriveCaps(page, [], []);
  const notify = derived.caps.includes("notify");
  const documents = Boolean(o.documents) && !o.smoke && !real && hasFiles(readTables(page).tables);
  const config = { theme: o.theme === "dark" ? "dark" : "light", channel, kv: o.kv ?? {}, notify, motion: o.motion, documents, use: usesActions(page), uses: calledUses(page), loop: DIALOG_LOOP_MESSAGE, tried: o.tried && !o.together && !o.smoke && !real ? TRIED_CHARS : 0 };
  // The internet and the AI model (app/reach.ts): never the real thing here. The smoke run is offline and the same every time.
  const reachConfig: PreviewReachConfig = {
    channel,
    sites: derived.sites,
    ask: derived.caps.includes("model"),
    answers: Boolean(o.answers) && !o.smoke && !real,
    ...(o.smoke && o.as === "slow" ? { hold: true } : {}),
    away: o.smoke && o.as === "slow" ? { fetch: SLOW_FETCH_MESSAGE, ask: SLOW_ASK_MESSAGE } : o.smoke ? { fetch: SMOKE_FETCH_MESSAGE, ask: SMOKE_ASK_MESSAGE } : { fetch: PREVIEW_FETCH_MESSAGE, ask: PREVIEW_ASK_MESSAGE },
    waitMs: PREVIEW_ASK_WAIT_MS,
    // The smoke run's Started fresh pass (the dark one, smoke.ts `themeOf`) goes without: an app must cope when a site is away.
    samples: o.smoke && (o.theme === "dark" || o.as === "slow") ? [] : previewSamples(page),
    sampleNote: o.smoke || (o.noted && !derived.sites.length) ? "" : PREVIEW_SAMPLE_NOTE,
  };
  const samples = `(${inScript(previewReach.toString())})(window, ${asJson(reachConfig)})`;
  const reach = real ? `(${inScript(bootRealUse.toString())})(window, ${asJson({ channel })}, ${samples})` : samples;
  const together = o.together && !o.smoke ? `, (${inScript(bootTogether.toString())})(window, ${asJson({ channel, me: o.together, waitMs: TOGETHER_WAIT_MS })})` : o.smoke && o.as === "look" ? ", async (own) => ({ ...own, may: () => false })" : "";
  const preview = `(${inScript(bootAppPreview.toString())})(window, ${asJson(config)}, ${reach}${together})`;
  const room = textRoomSource(o.textScale);
  const pointer = o.point && !o.smoke ? `\n(${inScript(bootPointer.toString())})(window, ${asJson({ channel })}${o.hand ? `, (${inScript(bootHand.toString())})(window, ${asJson({ channel, attr: SOURCE_ATTR, block: HAND_ATTR, mark: MARK_ATTR, palette: paletteOf(page).map((p) => p.name) })})` : ""});` : "";
  const words = o.words && !o.smoke ? `\n(${inScript(bootWords.toString())})(window, ${asJson({ channel, max: MAX_WORDS })});` : "";
  const look = o.look && !o.smoke ? `\n(${inScript(bootLook.toString())})(window, ${asJson({ channel })});` : "";
  const where = o.where && !o.smoke ? `\n(${inScript(bootWhere.toString())})(window, ${asJson({ channel, max: MAX_MARKS, stops: MAX_STOPS })});` : "";
  const spots = o.spots && !o.smoke ? `\n(${inScript(bootSpots.toString())})(window, ${asJson({ channel, max: MAX_SPOTS })});` : "";
  const watch = o.watch && !o.smoke ? `\n(${inScript(bootWatch.toString())})(window, ${asJson({ channel })});` : "";
  const pointAt = o.pointAt && !o.smoke
    ? `\n(${inScript(bootPointAt.toString())})(window, ${asJson({ channel })}, ${inScript(partWords.toString())}, ${inScript(readPointAt.toString())}, ${inScript(findParts.toString())});`
    : "";
  const tour = o.tour && !o.smoke ? `\n(${inScript(bootTour.toString())})(window, ${asJson({ channel })}, (${inScript(tourKit.toString())})(window, ${inScript(partWords.toString())}, ${asJson(o.tour)}));` : "";
  const screens = { channel, max: MAX_SCREENS, nameMax: MAX_SCREEN_NAME };
  const test = o.test && !o.smoke ? `\n(${inScript(bootTest.toString())})(window, ${asJson({ ...screens, ...o.test })}, ${inScript(screenTabs.toString())}, ${asJson(TEXT_VARS)});` : "";
  const views = o.views && !o.smoke ? `\n(${inScript(bootViews.toString())})(window, ${asJson(screens)}, ${inScript(screenTabs.toString())});` : "";
  const shots = o.shots && !o.smoke ? `\n(${inScript(bootShots.toString())})(window, ${asJson({ ...screens, ...(o.shots === "first" ? { settle: 40, wait: 60 } : { settle: SHOT_SETTLE_MS, wait: SHOT_WAIT_MS }) })}, ${inScript(screenTabs.toString())});` : "";
  const boot = `${room}\n${inScript(languageBoot(page, (!o.smoke && (globalThis as { miniHome?: Home }).miniHome) || null))}\n${inScript(daysSource(scriptText(page), Boolean(surfacesOf(page).tables)))}\n${inScript(appBootSource(surfacesOf(page), page, o.kv?.[SAMPLES_KEY] ? samplesAtStartSource() : ""))}\n${o.smoke ? `(${inScript(o.smoke)})(window, ${preview});` : `${preview};`}${pointer}${words}${look}${where}${spots}${watch}${pointAt}${tour}${test}${views}${shots}`;
  // Changed by hand, each part of the page says which tag of it it is (core/hand.ts).
  const doc = appPage(pointer && o.hand ? markSource(page) : page, `\n${documents ? CSP_DOCUMENTS : CSP_META}\n${pageLook(page, o.icon)}\n<script>${boot}</script>\n`);
  return real ? lockPage(doc, CSP_META) : doc;
}

/** What keeps an app in step with the text size (app/textRoom.ts) and says that a day is empty (app/emptyDays.ts), for the preview and the installed page. */
export const textRoomSource = (start?: number): string =>
  `(${inScript(bootTextRoom.toString())})(window${start && start !== 1 ? `, ${Number(start)}` : ""});\n(${inScript(bootEmptyDays.toString())})(window, ${asJson(EMPTY_DAYS_CSS)});`;

/**
 * An html app's page (as `sanitize` leaves it) with `head` added before anything of its own, and its script run through
 * `__mb.start` with a line map. The preview and the installable package (package.ts) both build on it. Its text sizes, and those
 * of the blocks it calls, follow the text size (app/textRoom.ts).
 */
export function appPage(source: string, head: string): string {
  const page = pageByText(source);
  // sanitize() always leaves a <head>, so the additions land before the app's own styles and scripts. A script written
  // before <head> is put in the head by the parser, so the additions go just before it instead.
  const open = /<head\b[^>]*>/i.exec(page);
  const script = runnableScript(page);
  const afterHead = open ? open.index + open[0].length : 0;
  const cut = script && script.start < afterHead ? script.start : afterHead;
  // The app's tools and scheduled jobs (app/tools.ts, app/jobs.ts), as functions the page can run too.
  head += toolPageScripts(page, page.slice(0, cut) + head);
  head += jobPageScripts(page, page.slice(0, cut) + head);
  if (!script) return page.slice(0, cut) + head + page.slice(cut);
  // Its `Date` is one whose days are the same for everybody (app/days.ts).
  const [own, ownEnd] = ownDate(script.body);
  const before = `${page.slice(0, cut)}${head}${page.slice(cut, script.start)}<script${script.module ? ' type="module"' : ""}>__mb.start(${own}function(localStorage,sessionStorage,mini){\n`;
  // The model's script sat inside a <script> already, so it holds no closing tag of its own.
  const map = `{at:${lineAt(before, before.length)},from:${lineAt(page, script.bodyStart)}}`;
  // The blocks it calls (an edit form, a board, a calendar; app/blocks.ts), after its own lines so those keep their numbers.
  const blocks = sizesByText(translate(blocksFor(script.body), wordsFor(pageLanguage(page))));
  return `${before}${ownDays(script.body)}\n${blocks ? `${blocks}\n` : ""}}${ownEnd},${map})</script>${page.slice(script.end)}`;
}

/** 1-based line of offset `i` in `text`. */
const lineAt = (text: string, i: number) => lines(text.slice(0, i)) + 1;
const lines = (text: string) => text.split("\n").length - 1;

/**
 * Serialised into an html app's preview after the runtime: storage, theme, and a guard against dialogs in a loop. Returns the
 * in-frame store, for `AppPreviewOptions.smoke`.
 */
function bootAppPreview(win: Window & { __mb?: unknown }, cfg: { theme: "light" | "dark"; motion?: "full" | "reduced"; channel: string; kv: Record<string, unknown>; notify: boolean; use?: boolean; uses: string[]; loop: string; tried?: number; documents?: boolean }, reach?: unknown, share?: unknown) {
  const mb = win.__mb as { kv(host: unknown, opts: { notify: boolean; reach?: unknown; use?: boolean; uses: string[] }): unknown; memory(seed: Record<string, unknown>, sampleUse?: unknown): { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>; dump(): Record<string, unknown> } };
  const store = mb.memory(cfg.kv, (reach as { sampleUse?: unknown } | undefined)?.sampleUse);
  // What the app holds, after each save that follows a press or a key of the person's. What it fills itself with as it starts is not
  // told: the next version does that again, in its own way.
  let theirs = false;
  const tell = () => {
    const all = JSON.stringify({ type: "tried", kv: store.dump() });
    try { win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: all.length > (cfg.tried ?? 0) ? '{"type":"tried"}' : all }, "*"); } catch { /* detached */ }
  };
  const host = !cfg.tried ? store : { ...store, cap: async (capability: string, op: string, args: Record<string, unknown>) => {
    const answer = await store.cap(capability, op, args);
    if (theirs && capability === "storage.kv" && (op === "setMany" || op === "deleteMany")) tell();
    return answer;
  } };
  if (cfg.tried) for (const press of ["pointerdown", "keydown"]) win.addEventListener(press, () => { theirs = true; }, true);
  mb.kv(share ? { ...host, share } : host, { notify: cfg.notify, reach, use: cfg.use, uses: cfg.uses });
  // Builder is the only one this page listens to: a copy of the app in another frame (the one with the person's own data, app/realPreview.ts)
  // cannot hand it anything. The page's messages to itself are its own business.
  win.addEventListener("message", (e) => { if (e.source && e.source !== win.parent && e.source !== win) e.stopImmediatePropagation(); }, true);
  if (cfg.documents) {
    // Builder has the script, and this page no network: it is asked for with the first document, and run as text.
    type Docs = { show(o: unknown): { end(): void } };
    const page = win as unknown as { miniDocuments?: Docs; miniDocumentsFrom?: () => Promise<Docs> };
    page.miniDocumentsFrom = () => new Promise<Docs>((ready, no) => {
      const done = () => { clearTimeout(timer); win.removeEventListener("message", heard); win.removeEventListener("mini-documents", done); if (page.miniDocuments) ready(page.miniDocuments); else no(new Error("There is no such script.")); };
      const timer = setTimeout(done, 15_000);
      const heard = (e: MessageEvent) => {
        const d = e.data;
        if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel || d.type !== "documents") return;
        if (typeof d.script !== "string" || !d.script) return done();
        const script = win.document.createElement("script");
        script.type = "module";
        script.textContent = `${d.script}\n;dispatchEvent(new Event("mini-documents"));`;
        win.document.head.append(script);
        script.remove();
      };
      win.addEventListener("mini-documents", done);
      win.addEventListener("message", heard);
      win.parent.postMessage({ miniPreview: 1, channel: cfg.channel, payload: '{"type":"documents"}' }, "*");
    });
  }
  const root = win.document.documentElement;
  const setTheme = (theme: "light" | "dark") => {
    root.classList.toggle("dark", theme === "dark");
    root.dataset.theme = theme;
  };
  setTheme(cfg.theme);
  if (cfg.motion) root.dataset.motion = cfg.motion;
  win.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== win.parent || !d || d.mini_preview_cmd !== 1 || d.channel !== cfg.channel) return;
    if (d.type === "theme" && (d.theme === "light" || d.theme === "dark")) setTheme(d.theme);
    if (d.type === "motion" && (d.motion === "full" || d.motion === "reduced")) root.dataset.motion = d.motion;
    if (d.type === "text-size" && typeof d.scale === "number" && d.scale >= 0.75 && d.scale <= 1.6) root.style.setProperty("--text-scale", String(d.scale));
  });
  // `allow-modals` lets a broken app open dialogs forever (`setInterval(alert)`), and each one blocks Builder. Two dialogs in a row
  // without the person pressing anything are allowed; after that they answer at once (as Cancel) until the next press.
  let inRow = 0;
  let told = false;
  const pressed = () => { inRow = 0; };
  win.addEventListener("pointerdown", pressed, true);
  win.addEventListener("keydown", pressed, true);
  const guard = <A extends unknown[], R>(open: (...args: A) => R, cancel: R) => (...args: A): R => {
    if (inRow >= 2) {
      if (!told) {
        told = true;
        try { win.parent.postMessage({ type: "app-error", message: cfg.loop, line: null }, "*"); } catch { /* detached */ }
      }
      return cancel;
    }
    inRow += 1;
    return open.apply(win, args);
  };
  win.alert = guard(win.alert, undefined);
  win.confirm = guard(win.confirm, false);
  win.prompt = guard(win.prompt, null);
  return store;
}

/** What the preview tabs offer for this draft, in order. */
export type PreviewTab = "view" | "widget" | "command" | "alert" | "skill" | "simulator";
export function previewTabs(d: Draft): PreviewTab[] {
  // An html app is one page.
  if (d.app) return ["view"];
  const parts = partsOf(d);
  const tabs: PreviewTab[] = [];
  if (d.surfaces.includes("main")) tabs.push("view");
  if (parts.some((p) => p.widgets?.length)) tabs.push("widget");
  if (parts.some((p) => (p.actions as { handler?: string }[] | undefined)?.some((a) => a.handler === "ui"))) tabs.push("command");
  if (parts.some((p) => p.topbar)) tabs.push("alert");
  if (d.surfaces.includes("skill")) tabs.push("skill");
  if (d.surfaces.includes("bot")) tabs.push("simulator");
  return tabs;
}

export const blueprintTitle = (d: Draft) => blueprint(d.blueprint).title;
