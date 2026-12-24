// The only file that talks to the Mini SDK for the UI: builds the `Services` the app is written against.
import { mini } from "@mini/sdk";
import { askForFolder } from "@mini/sdk/workspaceFolder";
import { Session } from "./core/session";
import { hostGlobals, workspaceOver } from "./workspace";
import { loadSamplePages } from "./pages";
import { kvOver } from "./store";
import { isFolderHeld, libraryTarget } from "./accessTaken";
import { FolderGate, passWord } from "./folderGate";
import { listTools, syncTools } from "./tools";
import { OpenPages } from "./openPages";
import type { Cap, Services } from "./services";

const cap: Cap = (c, o, a) => mini.cap(c, o, a);

/** Follows the app's storage (`storage.changed` names the key, never the value). A view that missed words is told so with no key. */
const onStored: Services["onStored"] = (fn) => {
  const offs = [
    mini.on("storage.changed", (e) => {
      const { workspace, key } = e as { workspace?: string; key?: string };
      if (workspace && mini.context?.workspace && workspace !== mini.context.workspace) return;
      fn(typeof key === "string" ? key : undefined);
    }),
    mini.on("hello", () => fn()),
    mini.on("events.lagged", () => fn()),
  ];
  return () => { for (const off of offs) off(); };
};

/** The rows of what is open here; none where the shell has no sidebar. */
function openRows(store: Services["store"], ws: Services["workspace"]): OpenPages | undefined {
  try {
    const pages = new OpenPages({ sidebar: mini.sidebar, instance: mini.view.instance }, store, ws);
    mini.on("lifecycle", ({ state }) => pages.lifecycle(state));
    return pages;
  } catch { return undefined; }
}

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the sandbox may refuse: use the old way */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.append(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return ok;
}

/** Starts a session with the person's saved tools loaded. `available` tells the Code surface whether a workspace folder exists. */
export async function makeServices(): Promise<Services> {
  const store = kvOver(cap);
  const raw = workspaceOver(cap);
  // What it can touch (accessTaken.ts): the shell's word that the person took the workspace folder back on the map, or put
  // it back. While it is taken nothing reads the folder; shown again, Moldable looks once (a put-back that sent no word). The
  // word is passed on to the worker (an agent's action) in storage.kv while it holds, so it does not ask either.
  const word = passWord(store, () => !gate.closed);
  const gate = new FolderGate<unknown>({ context: () => mini.context?.workspace, same: (a, b) => a === b, tell: (w) => { void word.tell(w); } });
  mini.on("access", (change) => { gate.access(change); });
  mini.on("context", () => { gate.contextChanged(); void findFolder(); });
  mini.on("visibility", (visible) => { if (!visible) return; void gate.lookAgain(() => raw.list("")); if (!ws.available) void findFolder(); });
  const ws = gate.guard(raw);
  // Whether this workspace has a folder: asked at the start, for another workspace, and on the way back from choosing one.
  const findFolder = async () => {
    const was = ws.available;
    try { await ws.list(""); ws.available = true; void word.forget(mini.context?.workspace); }
    catch (e) { if (!isFolderHeld(e)) ws.available = false; }
    if (ws.available !== was) gate.contextChanged();
  };
  window.addEventListener("focus", () => { if (!ws.available) void findFolder(); });
  const folder = {
    gate,
    openLibrary: () => { mini.ui.openView(libraryTarget()); },
    chooseFolder: () => { askForFolder(mini); },
  };
  const [, tools] = await Promise.all([
    // A folder taken back is still there: the banner says why it is not read, in place of "No workspace folder yet".
    findFolder(),
    listTools(store),
  ]);
  const listActions: Services["listActions"] = async () =>
    (await mini.actions.list().catch(() => [])).map((a: { id: string; title?: string; appName?: string }) => ({ id: a.id, title: a.title ?? a.id, app: a.appName }));
  const session = new Session(hostGlobals(ws, listActions));
  await session.loadTools(tools);
  let saved = session.listTools();
  session.onToolsChange(() => { const now = session.listTools(); void syncTools(store, saved, now); saved = now; });
  const team: Services["team"] = {
    where: () => {
      try {
        const s = mini.collab.scope();
        return s.kind === "personal" || !s.self ? null : { key: s.key, name: s.label.project || s.label.workspace };
      } catch { return null; }
    },
    onWhere: (f) => mini.collab.onScope(f),
    open: async () => (await import("./teamBook")).openTeamBook(mini.collab, { kv: mini.kv, workspace: mini.context?.workspace, did: (words, item) => mini.shared.did(words, item), gone: (page) => mini.shared.gone?.(page) }),
    openViews: async () => (await import("./teamViews")).openTeamViews(mini.collab),
    openValue: async (key) => (await import("./teamValue")).openTeamValue(mini.collab, key),
    openPins: async () => (await import("./teamPins")).openTeamPins(mini.collab),
    session: () => new Session(hostGlobals(ws, listActions)),
    items: { show: (item) => mini.shared.show(item), onOpen: (f) => mini.shared.onOpen(f), onInfo: (f) => mini.shared.onInfo(f), discuss: () => mini.shared.discuss(), did: (words, item) => mini.shared.did(words, item), onActive: (f) => mini.onActive(f) },
  };
  // `kind` is an extra field of create.note's data: Notes' intent map passes it to notes.create.v1 (a handler that does not
  // know it leaves it out, and the note is a plain one).
  const keepInNotes = async (markdown: string) =>
    (await mini.intents.send({ intent: "create.note", data: { text: markdown, kind: "notebook" } })).ok === true;
  return { session, store, workspace: ws, copy, loadSample: () => loadSamplePages(store), listActions, keepInNotes, folder, openPages: openRows(store, ws), team, onStored };
}
