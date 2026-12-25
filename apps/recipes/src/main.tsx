import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { Sidebar } from "./ui/Sidebar";
import { api, explain } from "./ui/api";
import { watchRunStop } from "./ui/runStop";
import { watchPointParts } from "./pointParts";
import { ownClock, sayTimesWith } from "./saidClock";
import "./ui/styles.css";

sayTimesWith(ownClock);
// Before `mini.ready()`: a press on Stop can open Recipes, and the command comes right after the view is ready.
watchRunStop(mini, api.stopRun, (text) => mini.ui.toast(text));
const root = document.getElementById("app")!;
mini.ready().then(
  (init) => {
    if (init.view?.id === "sidebar" || init.view?.slot === "sidebar-panel") { render(<Sidebar />, root); return; }
    render(<App />, root);
    // Change it by pointing: the Routines list is the part Recipes' one setting shapes (pointParts.ts). Only shows and opens.
    watchPointParts();
  },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
