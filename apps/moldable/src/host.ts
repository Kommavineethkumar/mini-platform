// The only file that talks to the Mini SDK for the UI: builds the `Services` the app is written against.
import { mini } from "@mini/sdk";
import { Session } from "./core/session";
import { hostGlobals, workspaceOver } from "./workspace";
import { loadSamplePages } from "./pages";
import { kvOver } from "./store";
import { listTools, syncTools } from "./tools";
import type { Cap, Services } from "./services";

const cap: Cap = (c, o, a) => mini.cap(c, o, a);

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
  const ws = workspaceOver(cap);
  const [, tools] = await Promise.all([
    ws.list("").catch(() => { ws.available = false; }),
    listTools(store),
  ]);
  const listActions: Services["listActions"] = async () =>
    (await mini.actions.list().catch(() => [])).map((a: { id: string; title?: string; appName?: string }) => ({ id: a.id, title: a.title ?? a.id, app: a.appName }));
  const session = new Session(hostGlobals(ws, listActions));
  await session.loadTools(tools);
  let saved = session.listTools();
  session.onToolsChange(() => { const now = session.listTools(); void syncTools(store, saved, now); saved = now; });
  // `kind` is an extra field of create.note's data: Notes' intent map passes it to notes.create.v1 (a handler that does not
  // know it leaves it out, and the note is a plain one). The shared IntentDataMap does not name it yet.
  const keepInNotes = async (markdown: string) =>
    (await mini.intents.send({ intent: "create.note", data: { text: markdown, kind: "notebook" } as { text: string } })).ok === true;
  return { session, store, workspace: ws, copy, loadSample: () => loadSamplePages(store), listActions, keepInNotes };
}
