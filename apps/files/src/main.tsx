import { watchMakeApp, watchProjectHere, watchProjectPick } from "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchAcross } from "./across/useAcross";
import { explain } from "./api";
import { watchPremended } from "./premended";
import "./styles.css";

const root = document.getElementById("app")!;
// Pre-mended (labs): the shell's word on the switch, for a failed save's three-part card (premended.ts). Listen before the
// handshake, so the first word after ready is heard.
watchPremended(mini);
// "Make an app from this…" (labs): whether the open file's More menu offers it (makeAppRow.ts).
watchMakeApp(mini);
// Projects (labs): what of the project the person is in is Files' own (project/).
watchProjectHere(mini);
// Projects (labs): whether "Add to project…" may be offered (toProject.ts).
watchProjectPick(mini);
// Copy to another workspace (labs): whether there is another one to copy to (across/).
watchAcross(mini);
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = explain(e); root.className = "boot-error"; },
);
