import { render } from "preact";
import "@mini/kit";
import "./ui/styles.css";
import { registerAgentActions } from "./agent";
import { MiniApiError } from "@mini/sdk";
import { mini, ready, viewInstance } from "./mini";
import { boot } from "./state";
import { ErrorNote } from "@mini/kit";
import { Main } from "./ui/Main";
import { KV } from "./core/types";

async function start() {
  const root = document.getElementById("app")!;
  try {
    await ready();
    await boot({ wipePrivate: !(await hasOtherMain()) });
    registerAgentActions();
    render(<Main />, root);
  } catch (e) {
    render(<div style={{ padding: 16 }}><ErrorNote error={e instanceof MiniApiError ? e : { message: (e as Error).message }} /></div>, root);
  }
}

/** A private-tab wipe only happens for the first main view of a session; a second pane must not delete the first one's tabs. */
async function hasOtherMain() {
  const f = await mini.kv.get<{ instance: string; at: number }>(KV.focus);
  return !!f && Date.now() - f.at < 6000 && f.instance !== viewInstance();
}

void start();
