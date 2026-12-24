// Opens Builder with a widget prefill, or with a sentence for an app to build, and receives requests for the normal install review.
import { signal } from "@preact/signals";
import { appById, layout, openView, toast } from "./store";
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
export const BUILDER_APP = "dev.mini.builder";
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

/** An app made by describing it in the Builder: its id ends in the six hex digits it got when it was first added, and it came from a file. */
export const madeInBuilder = (a: { id: string; source?: string; manifest: { publisher?: { id?: string } } }): boolean =>
  a.source === "file" && a.manifest.publisher?.id === "acme" && /^[a-z0-9.-]+-[0-9a-f]{6}$/.test(a.id);
/** Whether the Builder can be asked to change this app's name and icon: it made it, and it is here. It says so itself when it no longer keeps the app. */
export const canNameApp = (a: Parameters<typeof madeInBuilder>[0]): boolean => builderInstalled() && madeInBuilder(a);
/** Name and icon for an app the Builder made (docs/design/builder-app-icons.md). They are part of the app, so the Builder changes them. */
export function nameAppInBuilder(appId: string): boolean {
  return builderInstalled() && openView({ appId: BUILDER_APP, params: { nameApp: appId } }) !== null;
}

/** The Agent app's id: the one chat that takes an unsent draft through view params (`apps/agent/src/core/launch.ts`, `parseLaunch`). */
export const AGENT_APP = "dev.mini.agent";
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
export const builderInstallRequest = signal<{name:string;base64:string;naming?:true}|null>(null);
/** An app the Builder asks to share: the shell's Share window takes it from here, and nothing is sent before a press there. */
export const builderShareRequest = signal<{appId:string;version:string;name:string;base64:string;records:boolean}|null>(null);
/** The Builder pane that sent this message, or null: only its own frame, in a pane that is the Builder app, while it is on. */
const fromBuilderFrame = (source: MessageEventSource | null): boolean => {
  const frame=[...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find(frame=>frame.contentWindow===source);
  return !!frame && layout.peek().items.some(item=>item.id===frame.dataset.item&&item.appId===BUILDER_APP) && builderInstalled();
};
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
  if (value.type==="mini.builder.share") {
    const v=value as Record<string,unknown>;
    if (!fromBuilderFrame(event.source)) return;
    if (typeof v.base64==="string"&&v.base64.length>8*1024*1024) { toast("This app is too big to share from here."); return; }
    const ok=typeof v.base64==="string"&&typeof v.appId==="string"&&/^[a-z0-9.-]{3,100}$/.test(v.appId)&&typeof v.version==="string"&&/^\d+\.\d+\.\d+$/.test(v.version);
    if (ok) builderShareRequest.value={appId:v.appId as string,version:v.version as string,name:typeof v.name==="string"&&v.name.trim()?v.name.trim().slice(0,80):"Your app",base64:v.base64 as string,records:v.records===true};
    return;
  }
  if (value.type!=="mini.builder.install" || !("base64" in value) || typeof value.base64!=="string" || value.base64.length>8*1024*1024) return;
  if (!fromBuilderFrame(event.source)) return;
  builderInstallRequest.value={name:"name" in value&&typeof value.name==="string"?value.name.slice(0,80):"Your project",base64:value.base64,...("naming" in value&&value.naming===true?{naming:true as const}:{})};
});
