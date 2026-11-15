// THE hook the Mini App Builder will use (docs/design/app-kinds.md § 9.2; AK15, phase 6).
//
// "Build one" on a widget suggestion (AK10) opens the Builder with the app and the action filled in. When `dev.mini.builder` is
// installed and on, that is the Builder app itself, opened with the prefill as view params. When it is not, the stand-in is a dialog
// that explains the command that makes the widget (`mini app new <name> --kind app --surfaces widget`), with the app and the action
// it would show already named. `openBuilder` is the one entry point; nothing else shows the dialog.
import { signal } from "@preact/signals";
import { appById, openView } from "./store";

/** The app and the action a widget should be built for. */
export interface BuilderPrefill {
  /** The app whose data the widget shows (`dev.mini.notes`). */
  app: string;
  appName: string;
  /** The `none` action that would back the widget, when the suggestion came from one being pressed often. */
  action?: string;
  actionTitle?: string;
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
 */
export function openBuilder(p: BuilderPrefill): "app" | "dialog" {
  if (builderInstalled()) {
    const name = suggestedName(p);
    if (openView({ appId: BUILDER_APP, params: { ...p, name, kind: "app", surfaces: ["widget"], source: "shell" } }) !== null) { builderRequest.value = null; return "app"; }
  }
  builderRequest.value = p;
  return "dialog";
}
export const closeBuilder = () => { builderRequest.value = null; };
