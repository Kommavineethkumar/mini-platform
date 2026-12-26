// A finished download into the person's work (`labsDownloads`): the pure half. A press puts a copy in the workspace's folder
// (`host.webview` `keepDownload`, CONTRACT § 3.1.1) and opens it in the app for it. This file decides which app that is, which folder
// is offered, and what is said. The live half is src/keepDownload.ts.
import type { ProjectHere } from "@mini/kit";
import type { Download } from "./downloads";

export type KeepApp = "tables" | "reader" | "editor" | "files";
/** The button's words. In Files the copy is only shown, so its button names the copy and not an opening. */
export const KEEP_LABEL: Record<KeepApp, string> = { tables: "Open in Tables", reader: "Open in Reader", editor: "Open in Editor", files: "Keep in Files" };
export const APP_NAME: Record<KeepApp, string> = { tables: "Tables", reader: "Reader", editor: "Editor", files: "Files" };

const TABLE = /^(?:csv|tsv|xlsx)$/;
/**
 * Text and code the Editor's `open.file` takes. A list of what opens, so whatever is not on it is only shown in Files: programs,
 * installers, disk images, Office files with macros, and scripts that run with a double click or a line in a terminal (sh, ps1, bat,
 * js on Windows).
 */
const TEXT = /^(?:txt|text|log|md|markdown|mdx|rst|tex|srt|vtt|diff|patch|json|json5|jsonc|jsonl|ndjson|geojson|ya?ml|toml|xml|ini|cfg|conf|sql|graphql|proto|html?|css|scss|less|tsx?|mts|cts|jsx|mjs|cjs|vue|svelte|astro|py|rb|go|rs|java|kts?|swift|scala|c|cc|cpp|h|hpp|cs|php|lua|dart|exs?|tf)$/;

const endingOf = (name: string): string => /[^./\\]\.([A-Za-z0-9]{1,10})$/.exec(name.trim())?.[1]?.toLowerCase() ?? "";

/** The app a file of this name opens in, by the ending the computer itself goes by (the last one: "report.pdf.exe" is a program). */
export function appFor(name: string): KeepApp {
  const ending = endingOf(name);
  return TABLE.test(ending) ? "tables" : ending === "pdf" ? "reader" : TEXT.test(ending) ? "editor" : "files";
}
/** The app for a download: by the file on disk, whose name decides what it is. */
export const appForDownload = (d: Pick<Download, "name" | "path">): KeepApp => appFor(d.path || d.name);

/**
 * The type said with `open.file`. The Editor takes every `text/…`, so a table with the usual `text/csv` would bring up a choice of
 * apps after a press on "Open in Tables"; the older `application/…` name of the same type is one that only Tables takes.
 */
export function mimeFor(name: string): string | undefined {
  const ending = endingOf(name), app = appFor(name);
  if (ending === "csv") return "application/csv";
  if (ending === "tsv") return "application/tab-separated-values";
  return app === "reader" ? "application/pdf" : app === "editor" ? "text/plain" : undefined;
}

/** Where copies go when nothing else is said, and where Reader keeps the PDFs it gets itself (crates/mini-caps/src/web_pdf.rs `FOLDER`). */
export const KEEP_FOLDER = "downloads", PDF_FOLDER = "PDFs";
const FOLDER_MAX = 240;
// What a person can't see in a name, or that changes the order it reads in.
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is refused here.
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;

/** A folder of the workspace as it is typed or as another app said it: its path, or why it can't be one. "" is the workspace's own folder. */
export function readFolder(typed: string): { folder: string } | { problem: string } {
  const text = typed.trim();
  if (text.length > FOLDER_MAX || UNSEEN.test(text)) return { problem: "That folder’s name is too long, or has characters that can’t be shown." };
  // A full path of this computer is no folder in here, and would make a long row of new ones.
  if (/^(?:[\\/~$]|[A-Za-z]:)/.test(text)) return { problem: "Type a folder inside the workspace’s folder, like reports/2026." };
  const parts = text.split(/[\\/]+/).map((p) => p.trim()).filter((p) => p && p !== ".");
  if (parts.includes("..")) return { problem: "Type a folder inside the workspace’s folder, like reports/2026." };
  if (parts.some((p) => p.startsWith("."))) return { problem: "Files are not kept in hidden folders. Choose another one." };
  return { folder: parts.join("/") };
}

/** Where a copy goes by itself: the folder of the project the page belongs to, else the workspace's `downloads`, or `PDFs` for a PDF. */
export interface KeepPlace { folder: string; project?: string }
export function placeFor(d: Pick<Download, "tabId" | "name" | "path">, project: ProjectHere | null): KeepPlace {
  const mine = project?.folder && d.tabId && project.ids.has(d.tabId) ? readFolder(project.folder) : null;
  return mine && "folder" in mine && mine.folder ? { folder: `${mine.folder}/${KEEP_FOLDER}`, project: project?.name } : { folder: appForDownload(d) === "reader" ? PDF_FOLDER : KEEP_FOLDER };
}

/** A folder in a sentence. The workspace is named, as the computer has a Downloads folder of its own and the file is there too. */
export const folderWords = (folder: string): string => (folder ? `this workspace, in ${folder}` : "this workspace’s own folder");
/** Said under the button before the press. */
export const placeLine = (p: KeepPlace): string => `Keeps a copy in ${p.project ? `${p.project}, in ${p.folder}` : folderWords(p.folder)}`;

/** The copy of a download, remembered with its row: the path in the folder of the workspace it was made in. */
export interface Kept { path: string; workspace: string }
/** The folder a kept path is in. */
export const folderOf = (path: string): string => path.split("/").slice(0, -1).join("/");
export const keptLine = (k: Kept): string => `Kept in ${folderWords(folderOf(k.path))}`;

/** A path as the host or the saved list says it: plain and inside the workspace's folder, else undefined. */
export function readKeptPath(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > 1000 || UNSEEN.test(raw) || /^(?:[\\/~$]|[A-Za-z]:)/.test(raw)) return undefined;
  return raw.split(/[\\/]/).some((p) => !p || p === "." || p === "..") ? undefined : raw;
}
/** A saved `kept` read back field by field. */
export function readKept(raw: unknown): Kept | undefined {
  const k = raw as { path?: unknown; workspace?: unknown } | null | undefined;
  const path = readKeptPath(k?.path);
  return path && typeof k?.workspace === "string" && k.workspace && k.workspace.length <= 200 ? { path, workspace: k.workspace } : undefined;
}
/** The id the host gave a finished download, as an event or the saved list says it. */
export const readKeepId = (raw: unknown): string | undefined => (typeof raw === "string" && /^kd_[a-z0-9]{8,64}$/.test(raw) ? raw : undefined);

/**
 * Whether a copy can be offered: a finished file the host gave an id for (an older Mini gives none), or one kept before in this
 * workspace. Never for a private download or one the organization blocked.
 */
export const canKeep = (d: Download, workspace: string | undefined): boolean =>
  d.state === "completed" && !d.blocked && !d.private && !!d.path && (!!d.keepId || (!!d.kept && d.kept.workspace === workspace));

const REASON: Record<string, string> = {
  no_workspace_folder: "This workspace has no folder on this computer. Choose one in Settings › Accounts › Workspaces.",
  not_known: "Mini doesn’t know this download any more, as it is from before Mini was started again. The file is still where it was saved.",
  workspace_changed: "You switched to another workspace, so no copy was made.",
  source_gone: "The file is not where it was saved any more. Download it again.",
  source_changed: "The file has changed since it was downloaded, so no copy was made.",
  too_large: "The file is larger than 2 GB, which is too large to keep a copy of.",
  disk_full: "There is not enough room on the disk for a copy.",
  not_a_folder: "There is a file with that folder’s name. Choose another folder.",
  hidden_folder: "Files are not kept in hidden folders. Choose another one.",
  bad_folder: "Choose a folder inside the workspace’s folder.",
  name_taken: "Too many files there have that name. Choose another folder.",
  policy: "Your organisation doesn’t allow downloads in the Browser.",
};
/** The host's word for why there is no copy, or "". */
export function reasonOf(e: unknown): string {
  const detail = (e as { detail?: { reason?: unknown } } | null)?.detail;
  return typeof detail?.reason === "string" ? detail.reason : "";
}
/** Why there is no copy, in words. Never the host's own words for a program. */
export const keepProblem = (e: unknown): string =>
  REASON[reasonOf(e)] ?? ((e as { code?: unknown } | null)?.code === "forbidden" ? "Mini may not write in that folder. Choose another one." : "Couldn’t keep a copy. Try again.");
