import { Empty, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import "./ui/agent.css";
import { render } from "preact";
import { Chat } from "./ui/Chat";
import { hasLaunch, parseLaunch } from "./core/launch";
import { installShortcuts } from "./ui/CommandPalette";
import { Controller } from "./ui/controller";
import { bindViewLifecycle } from "./ui/lifecycle";
import { Panel } from "./ui/Panel";
import { RunView } from "./ui/RunView";
import { Tasks } from "./ui/Tasks";
import { publishSidebar } from "./ui/sidebar";

const root = document.getElementById("app")!;
document.documentElement.classList.add("mini");

async function boot() {
  render(<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}><Spinner size={16} /></div>, root);
  const viewParam = new URLSearchParams(location.search).get("view");
  let init;
  try {
    init = await mini.ready();
  } catch (e) {
    render(<Empty icon="agent" title="Open the Agent inside Mini" sub={`This page talks to Mini through the shell. ${(e as Error)?.message ?? ""}`} />, root);
    return;
  }
  const c = new Controller(mini, init);
  // Every view writes what it has unsent when hidden and lets go of it when the page goes (reload, close, a pane removed).
  bindViewLifecycle(c);
  const view = init.view?.id ?? viewParam ?? "main";
  const params = (init.view?.params ?? {}) as { runId?: string; conversationId?: string };
  const launch = parseLaunch(init.view?.params);
  if (view === "run") {
    render(<RunView c={c} runId={params.runId ?? new URLSearchParams(location.search).get("runId") ?? undefined} />, root);
    await c.load();
    return;
  }
  if (view === "tasks") {
    // The Tasks view on its own: opening a chat from it goes to the chat view.
    const openChat = () => {
      try {
        mini.ui.openView({ view: "main", slot: "full-page", params: { conversationId: c.state.conv?.id } } as never);
      } catch {
        // outside the shell
      }
    };
    render(<div class="ag-main" style={{ height: "100%" }}><Tasks c={c} onOpenChat={openChat} /></div>, root);
    await c.load();
    return;
  }
  render(view === "panel" ? <Panel c={c} /> : <Chat c={c} />, root);
  // ⌘K palette, ⌘/ shortcuts, ⌘I inspector, ⌘⇧B Bot Studio, ⌘⇧M memory, ⌘. stop. All need ⌘ or Ctrl, so typing is never taken.
  installShortcuts(c);
  // Opened by another view with a prompt or context (Browser "Ask the agent", Terminal hand-off, the palette): start a fresh chat for it.
  await c.load({ conversationId: params.conversationId, openLast: !hasLaunch(launch) || !!params.conversationId });
  c.applyLaunch(launch);
  c.watchHandoffs();
  publishSidebar(mini, c);
  // Top-bar action "New chat" (AK17).
  mini.handle("agent.chat.new.v1", async () => { c.newChat(); return { started: true }; });
}

void boot();
