// Makes what the launcher's "New" rows offer (make.ts), in the window that has the workspace, and shows it. The palette in that
// window calls `runMake`; the floating one sends `{ kind: "make" }`, which commands.ts hands here. An app's own action makes the
// thing, as the person, through the path every action of the launcher takes (paneRun.ts).
import * as MINI from "@mini/types/appIds";
import { headOf } from "../../state/headOf";
import type { ActionInfo } from "@mini/types";
import { api } from "../../api/client";
import { columns } from "../../state/layout";
import { openAdd } from "../../state/addOpen";
import { openUrl } from "../../state/openUrl";
import { openOnStage } from "../../state/stageMode";
import { appById, contexts, createWorkspace, failToast, focused, isRuntimeWindow, layout, newWorkspaceOpen, openCore, openView, toast } from "../../state/store";
import { recordAction } from "../../state/usage";
import { viewRows } from "../../state/viewRows";
import { askForFolder } from "../../state/workspaceFolder";
import { validateWorkspace } from "../../pages/settings/workspacesLogic";
import { notifyView } from "../appCommand";
import { focusFrontView } from "../focusReturn";
import { runAction } from "../paneRun";
import { sidebarCreate } from "../sidebar/commands";
import { AGENT, BROWSER, CREATIVE, FILES, FILE_CREATE, FOLDER_CREATE, NOTES, NOTE_CREATE, SESSION_KINDS, SESSION_TITLE_MAX, TERMINAL, newPath, type MakePick } from "./make";

const EDITOR = MINI.editor;
const on = (appId: string): boolean => appById.peek().get(appId)?.enabled === true;
const show = (appId: string, params?: Record<string, unknown>): string | null => {
  let id: string | null = null;
  openOnStage(() => { id = openView({ appId, ...(params ? { params } : {}) }); });
  focusFrontView();
  return id;
};
/** The view of the app that is in use, brought to the front, or a new one. */
const front = (appId: string): string | null => {
  const f = focused.peek();
  return f?.appId === appId && columns(layout.peek()).includes(f) ? f.id : show(appId);
};

/** A Browser that has just opened hears a command only once it has read its tabs, which is when it says which one it shows. */
async function tellBrowser(name: string): Promise<void> {
  const id = front(BROWSER);
  if (!id) return;
  for (let i = 0; i < 160 && !viewRows.peek().has(id); i++) await new Promise((r) => setTimeout(r, 50));
  await notifyView(id, name);
}

/** The folders a new file or folder goes in, made one at a time; one that is there already is left as it is. */
async function makeParents(path: string): Promise<void> {
  const parts = path.split("/").slice(0, -1);
  for (let i = 1; i <= parts.length; i++) {
    try { await api.invoke({ action: FOLDER_CREATE, input: { path: parts.slice(0, i).join("/") } }); } catch { /* it is there, or making the thing itself says what is wrong */ }
  }
}

async function run(actionId: string, input: Record<string, unknown>, said: string, open: (out: unknown) => void): Promise<void> {
  const a: ActionInfo | undefined = (await api.actions()).find((x) => x.id === actionId);
  if (!a) { toast("No app in Mini can make that now.", { icon: "warn" }); return; }
  await runAction(a, input, { viaBar: true, said: (out) => { open(out); return said; } });
}
const short = (s: string): string => (s.length > 60 ? `${headOf(s, 59).trimEnd()}…` : s);

export async function runMake(p: MakePick): Promise<void> {
  const name = p.name?.trim() ?? "";
  try {
    switch (p.make) {
      case "note":
        if (!name) { recordAction(NOTES, "notes.new.v1"); show(NOTES, { fresh: true }); return; }
        await run(NOTE_CREATE, { text: name }, `Made the note “${short(name)}”.`, (out) => { const id = (out as { id?: unknown } | null)?.id; show(NOTES, typeof id === "string" ? { noteId: id } : undefined); });
        return;
      case "file": case "folder": {
        const at = newPath(name);
        if ("problem" in at) { toast(at.problem, { icon: "warn" }); return; }
        await makeParents(at.path);
        const file = p.make === "file";
        await run(file ? FILE_CREATE : FOLDER_CREATE, { path: at.path }, `Made the ${p.make} ${short(at.path)}.`, () => { if (file) show(on(EDITOR) ? EDITOR : FILES, { path: at.path }); else show(FILES, { folder: at.path }); });
        return;
      }
      case "chat": {
        if (!front(AGENT)) return;
        const a = (await api.actions()).find((x) => x.id === "agent.chat.new.v1");
        if (a) await runAction(a, {}, { viaBar: true, said: "Started a new chat." });
        return;
      }
      case "terminal": recordAction(TERMINAL, "terminal.start.v1"); await sidebarCreate(TERMINAL); focusFrontView(); return;
      case "tab": if (name) { openUrl(name); focusFrontView(); return; } recordAction(BROWSER, "browser.tab.new.v1"); await tellBrowser("browser.newTab"); return;
      case "private": await tellBrowser("browser.newPrivateTab"); return;
      case "in-app": if (p.appId && on(p.appId)) { await sidebarCreate(p.appId); focusFrontView(); } return;
      case "session": {
        // Creative fills its form with these and waits: the person starts the session there (apps/creative/src/handoff.ts `readBegin`).
        const title = name.slice(0, SESSION_TITLE_MAX).trimEnd();
        show(CREATIVE, { begin: { ...(title ? { title } : {}), ...(p.session ? { kind: p.session } : {}) } });
        return;
      }
      case "record": if (p.appId && p.table) openAdd({ app: p.appId, table: p.table, ...(name ? { name } : {}) }); return;
      case "workspace": {
        if (isRuntimeWindow) return;
        const problem = name ? validateWorkspace({ name, folder: "" }, contexts.peek()?.local.map((w) => w.name)).name : "";
        if (name && !problem) { await createWorkspace(name); return; }
        if (problem) toast(problem, { icon: "warn" });
        newWorkspaceOpen.value = true;
        return;
      }
      case "choose-folder":
        // The folder first, then what was asked for: the file by its name, or Files, where New file is.
        if (!askForFolder(contexts.peek()?.active.workspace, () => { if (name) void runMake({ make: p.next ?? "file", name }); else show(FILES); })) {
          openCore("settings", "workspaces"); toast("Give this workspace a folder first. New files go in it.", { icon: "folder" });
        }
        return;
      default: return;
    }
  } catch (e) { failToast(e); }
}

const KINDS: ReadonlySet<string> = new Set(["note", "chat", "terminal", "tab", "private", "file", "folder", "workspace", "in-app", "session", "choose-folder", "record"]);
/** A pick of the floating launcher, checked: a kind Mini knows and a short name, and for a session one of its four kinds. */
export function runMakePayload(raw: Record<string, unknown>): void {
  if (typeof raw.make !== "string" || !KINDS.has(raw.make)) return;
  const session = raw.make === "session" ? SESSION_KINDS.find((k) => k === raw.session) : undefined;
  void runMake({ make: raw.make as MakePick["make"], ...(typeof raw.name === "string" ? { name: raw.name.slice(0, 2000) } : {}), ...(typeof raw.appId === "string" ? { appId: raw.appId } : {}), ...(session ? { session } : {}), ...(typeof raw.table === "string" ? { table: raw.table.slice(0, 60) } : {}), ...(raw.next === "file" || raw.next === "folder" ? { next: raw.next } : {}) });
}
