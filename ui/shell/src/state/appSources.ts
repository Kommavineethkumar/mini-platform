// The records of the person's own apps in the launcher's search (CONTRACT § 2 "Launcher commands", `launcher.search`). An app
// names one read-only action; it is asked with what is typed and answers a launcher list (sdk/types/launcher.ts), as its own
// screen would. Only an app the person put in Mini as a file, which is how one made in Builder gets there, or is developing: what
// is typed into the launcher goes to no app from a catalog or an organisation. Pure.
import { launcherActionAllowed, launcherSearchOf, readLauncherScreen, type LauncherDetail } from "@mini/types/launcher";
import type { ActionInfo } from "@mini/types";
import type { CrossHit } from "./crossSearch";

/** At most this many apps are asked for one search, in the order Mini lists them. */
export const OWN_APPS_MAX = 8;
/** At most this many rows of one app. */
export const OWN_ROWS = 4;
/** An app that takes longer is left out of this search. Rows of the others are shown meanwhile. */
export const OWN_WAIT_MS = 1500;

export interface OwnApp { id: string; enabled?: boolean; source?: string; manifest: unknown }
/** One app to ask: its action, and the manifest its rows are held to. */
export interface OwnSource { action: ActionInfo; manifest: unknown }

const OWN_SOURCES: ReadonlySet<unknown> = new Set(["file", "dev"]);

export function ownSources(apps: readonly OwnApp[], actions: readonly ActionInfo[]): OwnSource[] {
  return apps.flatMap((a) => {
    const id = a.enabled !== false && OWN_SOURCES.has(a.source) ? launcherSearchOf(a.manifest) : null;
    const action = id ? actions.find((x) => x.id === id && x.appId === a.id && x.sideEffect === "none") : undefined;
    return action ? [{ action, manifest: a.manifest }] : [];
  }).slice(0, OWN_APPS_MAX);
}

/** The rows of an answer that open something in the app itself. The app did the searching; nothing is filtered again. */
export function hitsFromOwnApp(out: unknown, { action, manifest }: OwnSource, max = OWN_ROWS): CrossHit[] {
  const { screen } = readLauncherScreen(out);
  if (screen?.screen !== "list") return [];
  const main = (manifest as { views?: { id?: string }[] } | null)?.views?.[0]?.id;
  return screen.sections.flatMap((s) => s.items).flatMap((it): CrossHit[] => {
    const open = it.actions?.[0];
    // A hit opens the app's main view (crossSearch.ts `hitTarget` names no other).
    if (open?.do !== "open" || open.view !== main || !open.params || !launcherActionAllowed(manifest, open)) return [];
    const detail: LauncherDetail | undefined = it.detail;
    return [{
      id: `record:${action.appId}:${it.id}`, kind: "record", title: it.title, sub: [action.appName, it.subtitle].filter(Boolean).join(" · "),
      appId: action.appId, ref: it.id, params: open.params, ...(detail ? { detail } : {}),
    }];
  }).slice(0, max);
}
