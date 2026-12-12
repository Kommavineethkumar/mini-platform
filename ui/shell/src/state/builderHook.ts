// Opens Builder with a widget prefill, or with a sentence for an app to build, and receives requests for the normal install review.
import { signal } from "@preact/signals";
import { appById, layout, openView } from "./store";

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
 * The single entry point. Called by the Suggested shelf ("Build one") and nothing else. Opens the Builder app with the prefill when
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


/** The Builder can request the shell's normal install review, never grant itself permissions. */
export const builderInstallRequest = signal<{name:string;base64:string}|null>(null);
if (typeof window !== "undefined") window.addEventListener("message", (event:MessageEvent) => {
  const value:unknown=event.data;
  if (!value || typeof value!=="object" || !("type" in value) || value.type!=="mini.builder.install" || !("base64" in value) || typeof value.base64!=="string" || value.base64.length>8*1024*1024) return;
  const frame=[...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find(frame=>frame.contentWindow===event.source);
  if (!frame || !layout.peek().items.some(item=>item.id===frame.dataset.item&&item.appId===BUILDER_APP) || !builderInstalled()) return;
  builderInstallRequest.value={name:"name" in value&&typeof value.name==="string"?value.name.slice(0,80):"Your project",base64:value.base64};
});
