import { watchMakeApp, watchProjectHere, watchProjectPick } from "@mini/kit"; // and its design tokens + styles (light/dark follow the shell)
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { explain } from "./core";
import "./styles.css";

// Projects (Labs): the project the person's sidebar shows, for the board's "In …" filter, and whether a task's More may offer
// "Add to project…" (@mini/kit projectHere.ts, projectPick.ts). Before the handshake, so nothing said right after it is missed.
watchProjectHere(mini);
watchProjectPick(mini);

const root = document.getElementById("app")!;
watchMakeApp(mini); // before the handshake: the shell may say it right after
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
