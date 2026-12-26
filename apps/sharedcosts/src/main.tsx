import { watchContactPick } from "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { App } from "./App";
import { messageOf } from "./shared";
import { changeShared, TEAM_ACTIONS } from "./teamAction";
import "./styles.css";
import "./insights.css";
import "./budget.css";

// "Choose from People" beside a box for names: heard before the handshake, so the first word on it is not missed.
watchContactPick(mini);

// A change to a group the team shares, asked of the agent. Registered here, so it is there when the first ask arrives.
for (const action of Object.keys(TEAM_ACTIONS) as (keyof typeof TEAM_ACTIONS)[]) mini.handle(action, async (input: unknown) => { await mini.ready(); return changeShared(action, input); });

const root = document.getElementById("app");
if (root) {
  mini.ready().then(
    () => render(<App />, root),
    (e) => { const p = document.createElement("p"); p.className = "boot-error"; p.textContent = messageOf(e); root.replaceChildren(p); },
  );
}
