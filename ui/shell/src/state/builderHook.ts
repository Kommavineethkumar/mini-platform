// Opens Builder with a widget prefill, or with a sentence for an app to build, and receives requests for the normal install review.
import { ASK_ID } from "@mini/types/appAsks";
import * as MINI from "@mini/types/appIds";
import { signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { type CarryParcel, readParcel } from "./carryApp";
import { resolveContext, sameContext } from "./contextSwitch";
import { movedFrom, followedWords } from "./moveWork";
import { copyPlaces } from "./placeCopy";
import { ownName } from "./toldApart";
import { activeContext, appById, contexts, focusedId, layout, openView, switchContext, toast } from "./store";
import { addUserPack, setThemePack, themePackPref } from "./themePack";

/** The app and the action a widget should be built for, or the sentence an app should be built from. */
export interface BuilderPrefill {
  /** The app whose data the widget shows (`dev.mini.notes`). */
  app: string;
  appName: string;
  /** The `none` action that would back the widget, when the suggestion came from one being pressed often. */
  action?: string;
  actionTitle?: string;
  /** An app to build instead of a widget: the sentence the Builder starts from (action and app titles, never content). `app` is then the Builder. */
  sentence?: string;
  /** Where the request came from, so the Builder can say "suggested because you use it often". */
  from: "suggestion" | "library";
}

/** The Builder app's id (AK15). */
export const BUILDER_APP = MINI.builder;
/** The request the stand-in dialog is showing, if any. */
export const builderRequest = signal<BuilderPrefill | null>(null);

/** A folder-safe name for the new package: `notes-widget`, or `notes-search-widget` when an action is given. */
export function suggestedName(p: Pick<BuilderPrefill, "app" | "action">): string {
  const part = (s: string) => s.replace(/^dev\.(mini|test)\./, "").replace(/\.v\d+$/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase();
  const a = part(p.app) || "app";
  const act = p.action ? part(p.action).replace(new RegExp(`^${a}-?`), "") : "";
  return [a, act, "widget"].filter(Boolean).join("-");
}

/** The command that scaffolds the widget today (`mini app new`, `crates/mini/src/appdev.rs`), with the prefill as comments a person can read. */
export function builderCommand(p: Pick<BuilderPrefill, "app" | "action">): string {
  return `mini app new ${suggestedName(p)} --kind app --surfaces widget`;
}

/** Is the Builder app here and switched on? */
export const builderInstalled = (): boolean => appById.value.get(BUILDER_APP)?.enabled === true;

/**
 * The single entry point. Called by the Suggested shelf ("Build one") only; the Agent route is `openAgentToBuild`. Opens the Builder app with the prefill when
 * it is installed; otherwise (or when the app could not be opened) shows the stand-in dialog. Says which one it used.
 *
 * A widget goes as `{app, appName, action?, actionTitle?, name, kind, surfaces, source: "shell"}`. An app to build goes as
 * `{prefill, from, source: "suggestion"}`, the shape the Agent takes an unsent draft in: `prefill` is the sentence, to be shown
 * in the Builder's sentence field and not submitted.
 */
export function openBuilder(p: BuilderPrefill): "app" | "dialog" {
  if (builderInstalled()) {
    const params = p.sentence ? { prefill: p.sentence, from: p.from, source: "suggestion" } : { ...p, name: suggestedName(p), kind: "app", surfaces: ["widget"], source: "shell" };
    if (openView({ appId: BUILDER_APP, params }) !== null) { builderRequest.value = null; return "app"; }
  }
  builderRequest.value = p;
  return "dialog";
}
export const closeBuilder = () => { builderRequest.value = null; };

/** The "Open the Builder" dialog the palette command asks for. Nothing is prepared for it: it only launches the Builder app. */
export const builderLaunch = signal(false);
export const askToOpenBuilder = () => { if (builderInstalled()) builderLaunch.value = true; };
export const closeBuilderLaunch = () => { builderLaunch.value = false; };
/** Open the Builder in a pane of its own, on a draft of its own (no widget prefill). Says whether it opened. */
export function launchBuilder(): boolean {
  builderLaunch.value = false;
  if (!builderInstalled()) return false;
  return openView({ appId: BUILDER_APP, params: { source: "palette" } }) !== null;
}

/** Nothing in the Library does what was searched for: the Builder, with those words in its box to add to. Nothing is made or sent. */
export function makeInBuilder(words: string): boolean {
  return builderInstalled() && openView({ appId: BUILDER_APP, params: { prefill: words.trim(), source: "suggestion" } }) !== null;
}

/**
 * The workspace each app was made in, by the app's id. Builder keeps an app in one workspace, and Mini has it in all of them, so the
 * way back to it may lead to another one. Noted when Builder sends the app here; kept on this device.
 */
const HOMES_KEY = "mini.builder.homes";
const HOMES_KEPT = 200;
type Home = Pick<Context, "account" | "org" | "workspace">;
const homes = (): Record<string, Home> => {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(HOMES_KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, Home>) : {};
  } catch { return {}; }
};
export function noteHome(appId: unknown, at: Context | null | undefined = activeContext.peek()): void {
  if (typeof appId !== "string" || !APP_ID.test(appId) || !at?.workspace) return;
  const { [appId]: _was, ...rest } = homes();
  const kept = Object.entries(rest).slice(-(HOMES_KEPT - 1));
  try { localStorage.setItem(HOMES_KEY, JSON.stringify(Object.fromEntries([...kept, [appId, { ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}), workspace: at.workspace }]]))); } catch { /* no storage: the way back looks in the open workspace */ }
}
/** The workspace the app was made in, while the person still has it. */
function homeOf(appId: string): Context | undefined {
  const home = homes()[appId];
  return home && typeof home.workspace === "string" ? resolveContext(contexts.peek(), home) ?? undefined : undefined;
}
/** True when this device recorded a local Builder workspace home for `appId`. */
export const hasLocalHome = (appId: string): boolean => homeOf(appId) !== undefined;

type MadeLike = { id: string; source?: string; manifest: { publisher?: { id?: string } } };
/** An app made by describing it in the Builder: its id ends in the six hex digits it got when it was first added, and it came from a file. */
export const madeInBuilder = (a: MadeLike): boolean =>
  a.source === "file" && a.manifest.publisher?.id === "acme" && /^[a-z0-9.-]+-[0-9a-f]{6}$/.test(a.id);
/** The same for an app that reached this Mini another way too: a teammate who has it from the workspace. */
export const sharedFromBuilder = (a: MadeLike): boolean => madeInBuilder({ ...a, source: "file" });
/** Whether the Builder can be asked to change this app: it made it, and it is here. It says so itself when it no longer keeps the app. */
export const canChangeApp = (a: MadeLike): boolean => builderInstalled() && (madeInBuilder(a) || homeOf(a.id) !== undefined);
/** Whether the installed package carries editable Builder source (`builder-source.json`) so the person can make a copy of it in any workspace. */
export const canCustomiseApp = (a: { customisable?: boolean }): boolean => builderInstalled() && a.customisable === true;
/** Installed app the person asked to customise in Builder (frame/CustomiseApp.tsx). */
export interface CustomiseRequest {
  appId: string; name: string;
  /** Not a copy: the person looks after this very app now and goes on making it. `newest` is the version people can get. */
  carryOn?: { newest: string };
}
export const builderCustomiseRequest = signal<CustomiseRequest | null>(null);
/** Opens the window for a copy of an installed app that carries editable source (frame/CustomiseApp.tsx). */
export function customiseAppInBuilder(a: { id: string; customisable?: boolean; manifest: { name: string } }): boolean {
  if (!canCustomiseApp(a)) return false;
  builderCustomiseRequest.value = { appId: a.id, name: ownName(a).trim() || "App" };
  return true;
}
/** Whether whoever looks after this app can go on making it here: it is kept in one of their Builders, or its installed copy carries what it is made of. */
export const canCarryOn = (appId: string): boolean => builderInstalled() && (homeOf(appId) !== undefined || appById.value.get(appId)?.customisable === true);
/** Opens an app the person looks after now (docs/design/builder-share.md, "Who looks after an app"): where they make it already, or else the sheet that brings it into their Builder as the same app. */
export function carryOnInBuilder(appId: string, name: string, newest: string): boolean {
  if (!canCarryOn(appId)) return false;
  // One they made here themselves. After another person made versions of it, the draft here is behind, and the sheet brings it up.
  const own = appById.peek().get(appId);
  if (homeOf(appId) && (!own?.customisable || (own.source === "file" && own.version === newest))) return changeAppInBuilder(appId);
  builderCustomiseRequest.value = { appId, name, carryOn: { newest } };
  return true;
}
/** Name and icon for an app the Builder made (docs/design/builder-app-icons.md). They are part of the app, so the Builder changes them. */
export function nameAppInBuilder(appId: string): boolean {
  return openMade(appId, { nameApp: appId });
}
/** The same from the Share window, for an app whose name is taken where it was going: once it has a new one, the Builder offers to share it. */
export function renameToShare(appId: string): boolean {
  return openMade(appId, { nameApp: appId, thenShare: "yes", once: crypto.randomUUID().replaceAll("-", "").slice(0, 16) });
}
/** Opens the app where it is made, to go on building it (docs/design/builder-updates.md). People keep the version they have meanwhile. */
export function changeAppInBuilder(appId: string): boolean {
  return openMade(appId, { changeApp: appId });
}
/** Opens the app where it is made and has it put right: what the vibe check finds, Builder changes, and checks again. */
export function fixVibeInBuilder(appId: string): boolean {
  // Mini opens a view again with what it was opened with: `once` keeps the fix from being made a second time then.
  return openMade(appId, { fixVibe: appId, once: crypto.randomUUID().replaceAll("-", "").slice(0, 16) });
}
/** Opens the app where it is made, with what somebody asked for in its box, to be read and changed before it is sent (frame/AppAsksDialog.tsx). `ask` is which of the team's asks it is. */
export function changeAskedInBuilder(appId: string, words: string, ask: string): boolean {
  return openMade(appId, { changeApp: appId, words, ask, once: crypto.randomUUID().replaceAll("-", "").slice(0, 16) });
}
/** Opens the Builder on one of its apps, in the workspace the app was made in. */
function openMade(appId: string, params: Record<string, string>): boolean {
  return builderInstalled() && openIn(homeOf(appId), params);
}
/** Opens a copy that the person made in another workspace (frame/CarryApp.tsx), there. */
export function openAppIn(context: Context, project: string): boolean {
  const there = resolveContext(contexts.peek(), context);
  return there !== null && openIn(there, { project });
}
function openIn(home: Context | undefined, params: Record<string, string>): boolean {
  if (!home || sameContext(home, activeContext.peek())) return openInBuilder(params);
  // Another workspace opens in its own time. A later switch wins, and then nothing opens here.
  void switchContext(home).then(() => { if (sameContext(home, activeContext.peek())) openInBuilder(params); });
  return true;
}
/** A new app for a project (docs/design/projects.md): Start, with the project named by the box. A Builder that is building opens another view of itself. */
export const startInBuilder = (forProject: { id: string; name: string; color: string; about?: string }): boolean => builderInstalled() && openInBuilder({ start: true, forProject });
/** Start, for a new app. */
export const makeAppInBuilder = (): boolean => builderInstalled() && openInBuilder({ start: true });
/** An app shown to the team while it is being made, by its key in Builder's room (apps/builder/src/core/handoff.ts `teamAppParam`). */
export const openTeamAppInBuilder = (key: string): boolean => builderInstalled() && openInBuilder({ teamApp: key });
/** Opens Builder straight onto one of its guided makers (theme, add-on, Agent setup, or widget). */
export function openBuilderMaker(kind: "theme" | "addon" | "agentsetup" | "widget", opts?: { app?: string; point?: string }): boolean {
  if (!builderInstalled()) return false;
  return openInBuilder({ start: kind, ...(opts?.app ? { app: opts.app } : {}), ...(opts?.point ? { point: opts.point } : {}) });
}
/**
 * The Builder that is on screen takes it, so there are not two of them on one app. Without this, a view that fills the window is
 * opened anew each time. One that is out of sight is brought back by `openView` itself.
 */
function openInBuilder(params: Record<string, unknown>): boolean {
  const open = layout.peek().items.filter((i) => i.appId === BUILDER_APP);
  const at = open.find((i) => i.id === focusedId.peek()) ?? open[0];
  return openView({ appId: BUILDER_APP, params, ...(at ? { instance: at.id, viewId: at.viewId } : {}) }) !== null;
}

/** The Agent app's id: the one chat that takes an unsent draft through view params (`apps/agent/src/core/launch.ts`, `parseLaunch`). */
export const AGENT_APP = MINI.agent;
/**
 * The draft the Agent starts from to build an app: it installs the built-in `mini-app` skill (`mini skill install`), reads the file
 * it wrote into its own context (installing alone does not load it) and follows it. The skill itself says where an app folder may
 * live (inside a Mini checkout, unless it is a `--script` service). The person reads the draft, adds what the app should do, and
 * presses send; nothing is sent for them.
 */
export const AGENT_BUILD_DRAFT = "Build me a Mini app. First run `mini skill install`, then read .claude/skills/mini-app/SKILL.md (in the folder you ran it from) and follow it. If `mini` is not found or the skill is not where it says, stop and tell me instead of guessing. Use `mini app new`, `mini app check` and `mini app pack`. Do not install the app yourself; I review and install it in Library. The app should: ";
/** Is the Agent here and switched on? */
export const agentInstalled = (): boolean => appById.value.get(AGENT_APP)?.enabled === true;
/** Open the Agent on the unsent build draft. Says whether it opened. `source` is not `palette`, so the Agent never sends it. */
export function openAgentToBuild(): boolean {
  if (!agentInstalled()) { toast("The Agent is off or not installed.", { icon: "warn" }); return false; }
  // A refusal from openView has already toasted its own reason; a second one here would only repeat it.
  return openView({ appId: AGENT_APP, params: { prefill: AGENT_BUILD_DRAFT, source: "builder" } }) !== null;
}

/** The Builder can request the shell's normal install review, never grant itself permissions. */
export const builderInstallRequest = signal<{name:string;base64:string;naming?:true;/** The app's row in Builder (`app:<id>`), for the projects that hold it. */row?:string}|null>(null);
const APP_ID = /^[a-z0-9.-]{3,100}$/;
/** Tells the open Builder where a version of its app went, so it can say which one people have. Never to whom. `asked`: it waits for an admin. */
export function tellBuilderSent(appId: string, version: string, to: "shared" | "file" | "asked"): void {
  for (const frame of document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")) {
    if (!layout.peek().items.some((item) => item.id === frame.dataset.item && item.appId === BUILDER_APP)) continue;
    try { frame.contentWindow?.postMessage({ type: "mini.builder.sent", appId, version, to }, "*"); } catch { /* frame gone */ }
  }
}
/** An app the Builder asks to share: the shell's Share window takes it from here, and nothing is sent before a press there. */
export const builderShareRequest = signal<{appId:string;version:string;name:string;base64:string;records:boolean}|null>(null);
/** What somebody asked for in an app was answered in the Builder: those who asked get a message (state/appAsksWire.ts). It names the ask and no more: the answer is read from the team's list. */
export const builderAnswered = signal<{appId:string;ask:string}|null>(null);
/** An installed app the Builder asks to settle in (docs/design/builder-settle-in.md). It names the app and no more: Mini reads what the app has, draws the switches, and changes nothing before a press on one. */
export const builderSettleRequest = signal<{appId:string}|null>(null);
/** The Builder pane that sent this message, or null: only its own frame, in a pane that is the Builder app, while it is on. */
const fromBuilderFrame = (source: MessageEventSource | null): boolean => {
  const frame=[...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find(frame=>frame.contentWindow===source);
  return !!frame && layout.peek().items.some(item=>item.id===frame.dataset.item&&item.appId===BUILDER_APP) && builderInstalled();
};
/** An app the Builder asks to take to another workspace, and the workspace it is in: the shell's own window asks where (frame/CarryApp.tsx). */
export interface CarryRequest { parcel: CarryParcel; from: string }
export const builderCarryRequest = signal<CarryRequest | null>(null);
const THEME_MAX = 64*1024;
const themeSentence = (errors: readonly string[]): string => errors.some(e=>/contrast|read/i.test(e)) ? "Mini could not use this theme: some text would be hard to read." : "Mini could not use this theme.";
/** The Builder hands over a theme it made. It is added to the person's own themes and chosen, and a notice with Undo says so. */
function applyBuilderTheme(pack: unknown, source: MessageEventSource | null): void {
  const reply = (r: { ok: boolean; name?: string; error?: string }) => { try { (source as Window | null)?.postMessage({ type: "mini.builder.theme.result", ...r }, "*"); } catch { /* frame gone */ } };
  let size = Infinity;
  try { size = JSON.stringify(pack)?.length ?? Infinity; } catch { /* not plain data */ }
  if (size > THEME_MAX) { reply({ ok: false, error: "This theme is too big for Mini to use." }); return; }
  const before = themePackPref.value;
  const r = addUserPack(pack);
  if (!r.ok) { reply({ ok: false, error: themeSentence(r.errors) }); return; }
  if (!setThemePack(r.pack.id)) { reply({ ok: false, error: "Mini could not use this theme." }); return; }
  toast(`Builder switched Mini to \u201c${r.pack.name}\u201d`, { action: "Undo", undo: true, onAction: () => { setThemePack(before !== null && before !== r.pack.id ? before : null); } });
  reply({ ok: true, name: r.pack.name });
}
if (typeof window !== "undefined") window.addEventListener("message", (event:MessageEvent) => {
  const value:unknown=event.data;
  if (!value || typeof value!=="object" || !("type" in value)) return;
  if (value.type==="mini.builder.theme") { if (fromBuilderFrame(event.source)) applyBuilderTheme("pack" in value ? value.pack : undefined, event.source); return; }
  if (value.type==="mini.builder.carry") {
    const from = activeContext.peek()?.workspace;
    if (!fromBuilderFrame(event.source) || !from) return;
    const parcel = readParcel(value as Record<string, unknown>);
    if (parcel) builderCarryRequest.value = { parcel, from }; else toast("This app could not be read, so it can't go to another workspace.", { icon: "warn" });
    return;
  }
  // Builder does not have the app that a link or a tab asked for. Mini knows where it is when it was moved from here (docs/design/builder-carry.md).
  if (value.type==="mini.builder.where") {
    const key="project" in value?value.project:undefined, tree=contexts.peek(), from=resolveContext(tree,{workspace:activeContext.peek()?.workspace??""});
    if (!fromBuilderFrame(event.source)||typeof key!=="string"||!from) return;
    const went=movedFrom(BUILDER_APP,from,{key}), to=went&&resolveContext(tree,went.to);
    if (went&&to) toast(followedWords(went.title,copyPlaces(tree,to)?.from.name??"the other workspace"),{icon:"move",private:true,action:"Open it there",onAction:()=>{openAppIn(to,went.toKey);}});
    return;
  }
  if (value.type==="mini.builder.share") {
    const v=value as Record<string,unknown>;
    if (!fromBuilderFrame(event.source)) return;
    if (typeof v.base64==="string"&&v.base64.length>8*1024*1024) { toast("This app is too big to share from here."); return; }
    const ok=typeof v.base64==="string"&&typeof v.appId==="string"&&APP_ID.test(v.appId)&&typeof v.version==="string"&&/^\d+\.\d+\.\d+$/.test(v.version);
    if (ok) noteHome(v.appId);
    if (ok) builderShareRequest.value={appId:v.appId as string,version:v.version as string,name:typeof v.name==="string"&&v.name.trim()?v.name.trim().slice(0,80):"Your app",base64:v.base64 as string,records:v.records===true};
    return;
  }
  if (value.type==="mini.builder.answered") {
    const v=value as Record<string,unknown>;
    if (!fromBuilderFrame(event.source)||typeof v.appId!=="string"||!APP_ID.test(v.appId)||typeof v.ask!=="string"||!ASK_ID.test(v.ask)) return;
    builderAnswered.value={appId:v.appId,ask:v.ask};
    return;
  }
  if (value.type==="mini.builder.settle") {
    const appId="appId" in value?value.appId:undefined;
    if (!fromBuilderFrame(event.source)||typeof appId!=="string"||!APP_ID.test(appId)) return;
    const app=appById.peek().get(appId);
    // Only an app that came from outside Mini, and is here: Mini's own have their places already.
    if (app?.firstParty===true) return;
    if (!app?.enabled) { toast("That app is not in your Mini, or it is off."); return; }
    builderSettleRequest.value={appId};
    return;
  }
  if (value.type!=="mini.builder.install" || !("base64" in value) || typeof value.base64!=="string") return;
  if (!fromBuilderFrame(event.source)) return;
  if (value.base64.length>8*1024*1024) { toast("This app is too big to add to Mini. Use fewer or smaller pictures in it, then try again."); return; }
  if ("appId" in value) noteHome(value.appId);
  // An update names no row: an app the person took out of a project stays out.
  builderInstallRequest.value={name:"name" in value&&typeof value.name==="string"?value.name.slice(0,80):"Your project",base64:value.base64,...("naming" in value&&value.naming===true?{naming:true as const}:{}),...("row" in value&&typeof value.row==="string"&&!("appId" in value&&typeof value.appId==="string"&&appById.peek().has(value.appId))&&/^app:[\w.:-]{1,120}$/.test(value.row)?{row:value.row}:{})};
});
