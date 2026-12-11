import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { Sidebar } from "./ui/Sidebar";
import { explain } from "./ui/api";
import { watchPointParts } from "./pointParts";
import "./ui/styles.css";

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
