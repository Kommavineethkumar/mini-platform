import { render } from "preact";
import "@mini/kit";
import "./ui/styles.css";
import { registerAgentActions, registerForwarders } from "./agent";
import { HostError, mini } from "./host";
import { boot } from "./state";
import { ErrorNote } from "@mini/kit";
import { Main } from "./ui/Main";
import { Sidebar } from "./ui/Sidebar";

async function start() {
  const root = document.getElementById("app")!;
  try {
    const init = await mini.ready();
    const sidebar = init.view.id === "sidebar";
    await boot({ wipePrivate: !sidebar && !(await hasOtherMain()), light: sidebar });
    if (sidebar) registerForwarders(); else registerAgentActions();
    render(sidebar ? <Sidebar /> : <Main />, root);
  } catch (e) {
    render(<div style={{ padding: 16 }}><ErrorNote error={e instanceof HostError ? e : { message: (e as Error).message }} /></div>, root);
  }
}

/** A private-tab wipe only happens for the first main view of a session; a second pane must not delete the first one's tabs. */
async function hasOtherMain() {
  const f = await mini.kv.get<{ instance: string; at: number }>("browser.focus");
  return !!f && Date.now() - f.at < 6000 && f.instance !== mini.init?.view.instance;
}

void start();
