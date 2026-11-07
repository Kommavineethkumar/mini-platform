import { Empty, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import "./ui/agent.css";
import { render } from "preact";
import { Chat } from "./ui/Chat";
import { hasLaunch, parseLaunch } from "./core/launch";
import { Controller } from "./ui/controller";
import { Panel } from "./ui/Panel";
import { RunView } from "./ui/RunView";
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
  const view = init.view?.id ?? viewParam ?? "main";
  const params = (init.view?.params ?? {}) as { runId?: string; conversationId?: string };
  const launch = parseLaunch(init.view?.params);
  if (view === "run") {
    render(<RunView c={c} runId={params.runId ?? new URLSearchParams(location.search).get("runId") ?? undefined} />, root);
    await c.load();
    return;
  }
  render(view === "panel" ? <Panel c={c} /> : <Chat c={c} />, root);
  // Opened by another view with a prompt or context (Browser "Ask the agent", Terminal hand-off, the palette): start a fresh chat for it.
  await c.load({ conversationId: params.conversationId, openLast: !hasLaunch(launch) || !!params.conversationId });
  c.applyLaunch(launch);
  c.watchHandoffs();
  publishSidebar(mini, c);
}

void boot();
