import teamSource from "@mini/sdk/team-records.iife?raw";
import preactSource from "../../node_modules/preact/dist/preact.min.umd.js?raw";
import hooksSource from "../../node_modules/preact/hooks/dist/hooks.umd.js?raw";
import { agentActions, reachedActions } from "./app/crossApp";
import { jobsOf } from "./app/jobs";
import { NEWS_KEY, type NewsConfig, newsLine } from "./app/news";
import { appKitStyle } from "./app/kit";
import { daysSource } from "./app/days";
import { languageBoot, pageLanguage, wordsFor } from "./app/language";
import { PANEL_FILE, recordsPanelSource, recordsWaySource } from "./app/recordsPanel";
import { REPORTS_FILE } from "./app/reports";
import { TOUR_FILE, TOUR_KEY, TOUR_NAME, tourAboutOf, tourSource, tourWay, type TourWayConfig } from "./app/tour";
import { miniKeysSource } from "./app/miniKeys";
import { reportsPanelSource } from "./app/reportsPanel";
import { appBootSource, KV_PREFIX } from "./app/runtime";
import { RECORD_PREFIX } from "./app/records";
import { sanitize } from "./app/sanitize";
import { usesRecordLinks } from "./app/sharedRecordLinks";
import { teamKeyFor } from "./app/team";
import { teamWords } from "./app/teamWords";
import { sourcesBootSource } from "./app/sources";
import { effectiveUses } from "./app/uses";
import { withoutCalls } from "./app/siteCalls";
import { withoutWeb } from "./app/webData";
import { appWorkerSource, scriptText, surfacesOf } from "./app/surfaces";
import { addonPackageFiles } from "./addonApp";
import { faceOf, faceSvg, iconLayerFiles } from "./appIcon";
import { appCapabilities, scaffoldFiles, draftToManifest } from "./generate";
import { installedAppRuntime, installedHost, installedRuntime } from "./installedRuntime";
import { BUILDER_SOURCE_FILE, builderSourceJson } from "./sourceParcel";
import { appPage, textRoomSource } from "./preview";
import { visualRuntime } from "./visualRuntime";
import { zipFiles } from "./zip";
import type { AppDraft, Draft } from "./types";
const script = (text: string) => text.replace(/<\/script/gi, "<\\/script");
// Matches @mini/sdk's ?mb= boot script so Builder-installed apps paint in the shell's dark/light scheme on frame 0 with zero flash.
const MB_BOOT = `(function(){try{var q=new URLSearchParams(location.search).get("mb");if(!q)return;var b=JSON.parse(q),r=document.documentElement;if(b.d===1)r.classList.add("dark");r.style.colorScheme=b.d===1?"dark":"light";var t=b.t;if(t&&typeof t==="object")for(var k in t){var v=t[k];if(/^[a-z][a-z0-9-]{0,40}$/.test(k)&&typeof v==="string"&&v.length<80&&/^[#a-zA-Z0-9(),.%\\s/+-]+$/.test(v))r.style.setProperty("--"+k,v)}}catch(e){}})();`;
const KIT = `<link rel="preload" as="font" type="font/woff2" href="/shared/v1/fonts/GoogleSans-Variable-Latin.woff2" crossorigin><link rel="stylesheet" href="/shared/v1/kit.css">`;
/**
 * Narrows the host's CSP for an html app (crates/mini-host/src/assets.rs): no forms, frames, plugins, workers or `<base>`.
 * `connect-src` is narrowed at run time, once the handshake names the Mini origin (installedAppRuntime). Popups cannot be
 * turned off by a meta CSP: Mini's shell leaves `allow-popups` out of the app's frame (`frameSandbox`, ui/shell AppFrame.tsx).
 */
export const APP_CSP = `<meta http-equiv="Content-Security-Policy" content="base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src blob:">`;

/** A listing's own line about the app: at most 140 characters, cut between words. */
const summaryLine = (text: string): string => {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= 140 ? one : `${one.slice(0, 139).replace(/\s+\S*$/, "")}…`;
};

export function installPackage(draft: Draft): Uint8Array {
  if (draft.app) return appPackage(draft, draft.app);
  if (draft.addon) return zipFiles(addonPackageFiles(draft, draft.addon));
  if (!draft.visual)
    throw new Error(
      "Use the visual studio to prepare an installable project. Code projects can be exported and built.",
    );
  const files = scaffoldFiles(draft);
  const manifest = draftToManifest(draft);
  const compiled: Record<string, string> = {
    "manifest.json": JSON.stringify(manifest),
    "icon.svg": files["icon.svg"],
    "worker.js": draft.files.worker,
  };
  for (const [path, text] of Object.entries(files))
    if (path.startsWith("static/")) compiled[path.slice(7)] = text;
  const bootstrap = `${miniKeysSource()}(${installedRuntime.toString()})(${JSON.stringify(draft.visual.blocks)},(${visualRuntime.toString()}),preact,preactHooks,(${installedHost.toString()}));`;
  compiled["ui/index.html"] =
    `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script>${MB_BOOT}</script>${KIT}</head><body class="mini-root"><div id="app"></div><script>${script(preactSource)}</script><script>${script(hooksSource)}</script><script>${script(bootstrap)}</script></body></html>`;
  return zipFiles(compiled);
}

/**
 * An html app (build plan E12): the manifest, the icon, and the app's own page with the kit stylesheet and one boot script
 * before anything of its own. The boot is the ?mb= theme, `appBootSource()` and installedAppRuntime, which binds the
 * storage shim to Mini; the app's script then runs through `__mb.start` as in the preview. The charset is said here, since a
 * model may leave it out and "·" or "₹" would then show as two wrong characters.
 */
function appPackage(draft: Draft, app: AppDraft): Uint8Array {
  const asked = appCapabilities(app);
  const caps = asked.map((c) => c.id);
  // The sites the runtime lets `mini.fetch` reach are the manifest's own `net.fetch` hosts, so the two cannot differ.
  const reach = { sites: asked.find((c) => c.id === "net.fetch")?.hosts ?? [], ask: caps.includes("model"), live: true };
  const use = reachedActions(app.html), setup = agentActions(app.html).length > 0;
  const page = sanitize(app.html).html;
  const surfaces = surfacesOf(page);
  // Changes made behind the open page (the Agent, a job, another pane) reach an app that keeps records or has jobs.
  const team = teamKeyFor(draft, surfaces);
  // The line above an app with shared records speaks the app's language.
  const said = team ? teamWords(wordsFor(pageLanguage(page))) : null;
  const jobs = jobsOf(page).length > 0;
  const watch = Boolean(surfaces.tables) || jobs;
  const uses = { kv: caps.includes("storage.kv") || use.length > 0 || !!surfaces.recordsRead, notify: caps.includes("notify"), uses: effectiveUses(app.html, app.header.uses).map((use) => use.id), reach, ...(use.length ? { use } : {}), ...(watch ? { watch: true } : {}), ...(surfaces.sharedRead || surfaces.recordsRead || caps.includes("shared.data") ? { shared: true } : {}), ...(surfaces.tables ? { records: true } : {}), ...(surfaces.links ? { open: true } : {}), ...(surfaces.sends || setup ? { send: true } : {}), ...(surfaces.shows || usesRecordLinks(page, surfaces.tables ?? []) ? { show: true } : {}), ...(team ? { team } : {}), ...(said ? { said } : {}), ...(jobs ? { jobsOf: draft.id } : {}) };
  // What its maker says is new in this version. Which one a person read is kept in the app's own storage, so an app without any tells nothing.
  const told = draft.sent?.find((x) => x.version === draft.version)?.news ?? [], notes = caps.includes("storage.kv") ? told : [];
  const news: NewsConfig = { version: draft.version, notes, key: NEWS_KEY, own: [KV_PREFIX, RECORD_PREFIX] };
  // Someone new to it is shown around, unless its maker turned that off.
  const tour: TourWayConfig | null = draft.tour?.off ? null : { file: TOUR_FILE, name: TOUR_NAME, key: TOUR_KEY, kept: caps.includes("storage.kv") };
  const worker = appWorkerSource(draft, app, reach.sites);
  const source = builderSourceJson(draft, app, page);
  const boot = `${MB_BOOT}\n${languageBoot(page)}\n${daysSource(scriptText(page), Boolean(surfaces.tables))}\n${miniKeysSource()}\n${textRoomSource()}\n${team ? `${teamSource}\n` : ""}${appBootSource(surfaces, page, surfaces.tables ? recordsWaySource(wordsFor(pageLanguage(page))) : "")}${sourcesBootSource(app.html)}\n(${installedAppRuntime.toString()})((${installedHost.toString()}),${JSON.stringify(uses)},${tour ? `(${tourWay.toString()}),${JSON.stringify(tour)}` : "undefined,undefined"}${notes.length ? `,(${newsLine.toString()}),${JSON.stringify(news)}` : ""});`;
  // The same words where Mini offers the update, before anyone takes it (docs/CONTRACT.md "Listing material").
  // Only this version's: what came before it is told inside the app, to those who missed it.
  const isNew = told.find((n) => n.version === draft.version)?.text;
  return zipFiles({
    "manifest.json": JSON.stringify(draftToManifest(draft)),
    ...(isNew ? { "listing/listing.json": JSON.stringify({ summary: summaryLine(draft.description), whatsNew: isNew.slice(0, 600) }) } : {}),
    "icon.svg": faceSvg(faceOf(draft)),
    // Each layer of a drawn icon on its own too, which is what lets Mini move them apart (developer/app-icons.md).
    ...iconLayerFiles(draft),
    ...(source ? { [BUILDER_SOURCE_FILE]: source } : {}),
    ...(worker ? { "worker.js": worker } : {}),
    ...(surfaces.tables ? { [`ui/${PANEL_FILE}`]: recordsPanelSource(draft.name.trim() || "App", wordsFor(pageLanguage(page))), [`ui/${REPORTS_FILE}`]: reportsPanelSource(draft.name.trim() || "App", wordsFor(pageLanguage(page))) } : {}),
    ...(tour ? { [`ui/${TOUR_FILE}`]: tourSource({ ...tourAboutOf(draft, page), steps: draft.tour?.steps ?? [] }) } : {}),
    // What it reads from websites is in the boot script by now.
    "ui/index.html": appPage(withoutCalls(withoutWeb(page)), `\n<meta charset="utf-8">\n${APP_CSP}\n${KIT}\n${appKitStyle(page)}\n<script>${script(boot)}</script>\n`),
  });
}

export function base64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192)
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(out);
}
