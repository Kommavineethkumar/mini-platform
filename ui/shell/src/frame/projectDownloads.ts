// A project's downloads go in its folder (Labs: `labs.projects`; docs/design/projects.md, "Its downloads"). The Browser says which rows of its
// Downloads list the person wants moved (`project.downloads`), Mini's host moves the files, and the project points at them in Files from
// then on. The Browser never learns the folder before that, and cannot name a path or a folder: both are chosen here and by the host.
//
// Heard only from a Browser frame, for a project of the workspace in front, with the lab on and nobody beside the person. A press
// counts only in the frame the person is using; without one (`auto`) only for a project that takes its downloads by itself. Putting a
// file in a team's project shares it with nobody: the file stays in the workspace's folder on this computer.
import { DOWNLOADS_TOLD, type DownloadsAsk, type FiledRow } from "@mini/types/projectDownloads";
import { api } from "../api/client";
import { announce } from "../state/announce";
import { labProjects } from "../state/labSignals";
import { FILES_APP, itemKey, OPEN_PREFIX, type Project, type ProjectItem } from "../state/projects";
import { addFound, dropFound, editProject, onlyYou, projects, projectsLocked, UNDO_MS } from "../state/projectsStore";
import { activeContext, toast } from "../state/store";
import { allFrames, post, tapFrameMessages, type FrameCtx } from "./bridge";
import { BROWSER_APP } from "./premendedPortal";
import { downloadsFolder, projectFolder, projectKey, workspaceFolder } from "./projectFrames";
import { frameHasKeyboard } from "./runKeys";

const byKey = (key: string): Project | undefined => projects.peek().find((p) => projectKey(p) === key);
const files = (n: number) => (n === 1 ? "1 file" : `${n} files`);

/** Why what did not move stayed, in a sentence. */
export function stayedWords(left: readonly { reason: string }[]): string {
  if (!left.length) return "";
  const one = left.length === 1, all = (r: string) => left.every((l) => l.reason === r);
  if (all("gone")) return one ? "It is not in your Downloads folder any more." : `${files(left.length)} are not in your Downloads folder any more.`;
  if (all("long")) return one ? "Its name is too long." : `${files(left.length)} have names that are too long.`;
  return `${one ? "1 file" : files(left.length)} stayed in Downloads.`;
}

/** Turn "each new download goes there by itself" on or off. */
export function takeAlways(key: string, on: boolean): void {
  const p = byKey(key);
  if (!p) return;
  const { always: _, ...rest } = p.downloads ?? {};
  if (editProject(p.id, { downloads: on ? { ...rest, always: true } : rest })) announce(on ? `New downloads go to ${p.name}` : `New downloads stay in Downloads`);
}

/** Every Browser view of the workspace keeps its own list, so each is told where the files are now. */
function tell(workspace: string, done: readonly string[], rows: readonly FiledRow[]): void {
  for (const ctx of allFrames()) if (ctx.ready && ctx.appId === BROWSER_APP && ctx.context?.workspace === workspace) post(ctx, { type: "command", name: DOWNLOADS_TOLD, args: { done, rows } });
}

/** One at a time: two in the same moment would each make the project's folder. */
let last: Promise<unknown> = Promise.resolve();

async function move(ask: DownloadsAsk, workspace: string): Promise<void> {
  const context = activeContext.peek(), p = byKey(ask.project), key = ask.project;
  const root = workspaceFolder();
  if (!context || context.workspace !== workspace || !p || !root) { tell(workspace, ask.ids, []); return; }
  const folder = downloadsFolder(p, root), own = !projectFolder(p.env?.folder, root) && !p.downloads?.folder;
  const said = (name: string) => (onlyYou.peek() ? name : "the project");
  try {
    const r = await api.fileDownloads({ context, ids: ask.ids, folder });
    tell(workspace, ask.ids, r.moved.map(({ id, path, name }) => ({ id, path, name, filed: key })));
    if (!r.moved.length) { if (!ask.auto) toast(`Nothing was moved. ${stayedWords(r.left)}`.trim(), { icon: "warn" }); return; }
    const now = Date.now();
    const items = new Map(r.moved.flatMap((m): [string, ProjectItem][] => (m.item ? [[m.id, { appId: FILES_APP, id: `${OPEN_PREFIX}${m.item}`, kind: "item", title: m.name, addedAt: now }]] : [])));
    // Kept, so the project's downloads stay together when it gets another name.
    if (own) { const cur = byKey(key); if (cur) editProject(cur.id, { downloads: { ...cur.downloads, folder } }); }
    const cur = byKey(key), had = new Set(cur?.items.map(itemKey));
    // By row, so an Undo that puts back only some takes only those out.
    const added = new Map([...items].map(([row, i]) => [row, itemKey(i)] as const).filter(([, k]) => !had.has(k)));
    if (cur) addFound(cur.id, [...items.values()]);
    const what = r.moved.length === 1 ? (onlyYou.peek() ? r.moved[0]?.name : "1 file") : files(r.moved.length);
    const undo = r.undo;
    toast([`Moved ${what} to ${said(p.name)}${onlyYou.peek() ? `, in the folder ${folder}` : ""}.`, stayedWords(r.left)].filter(Boolean).join(" "), {
      icon: "folder", ttl: UNDO_MS,
      ...(undo ? { action: "Undo", undo: true, onAction: () => { void putBack(undo, workspace, key, added, own); } } : {}),
      ...(undo && !cur?.downloads?.always ? { second: { label: "Always do this", run: () => takeAlways(key, true) } } : {}),
    });
  } catch (e) {
    tell(workspace, ask.ids, []);
    toast(e instanceof Error && e.message ? e.message : "The download could not be moved. It is still in Downloads.", { icon: "warn" });
  }
}

async function putBack(undo: string, workspace: string, key: string, added: ReadonlyMap<string, string>, own: boolean): Promise<void> {
  try {
    const r = await api.unfileDownloads(undo);
    const p = byKey(key);
    tell(workspace, r.moved.map((m) => m.id), r.moved.map(({ id, path, name }) => ({ id, path, name })));
    // What stayed in the folder stays in the project.
    if (p) dropFound(p.id, new Set(r.moved.flatMap((m) => added.get(m.id) ?? [])));
    if (p && own && !r.left.length) editProject(p.id, { downloads: p.downloads?.always ? { always: true } : {} });
    if (r.left.length) toast(`${r.left.length === 1 ? "1 file was" : `${files(r.left.length)} were`} changed or moved since, so ${r.left.length === 1 ? "it stays" : "they stay"} in the project.`, { icon: "warn" });
    else announce("Moved back to Downloads");
  } catch (e) { toast(e instanceof Error && e.message ? e.message : "This could not be undone. The files are in the project's folder.", { icon: "warn" }); }
}

function hear(ctx: FrameCtx, ask: DownloadsAsk): void {
  const workspace = ctx.context?.workspace;
  if (ctx.appId !== BROWSER_APP || !workspace) return;
  const may = labProjects.peek() && !projectsLocked.peek() && onlyYou.peek() && activeContext.peek()?.workspace === workspace
    && (ask.auto ? !!byKey(ask.project)?.downloads?.always : frameHasKeyboard(ctx));
  if (!may) { tell(workspace, ask.ids, []); return; }
  last = last.then(() => move(ask, workspace));
}

let wired = false;
/** Hear the Browser. Idempotent. */
export function wireProjectDownloads(): void {
  if (wired) return;
  wired = true;
  tapFrameMessages((ctx, msg) => { if (msg.type === "project.downloads") hear(ctx, msg); });
}
