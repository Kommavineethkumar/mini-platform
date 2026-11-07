import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./ui/App";
import { Sidebar } from "./ui/Sidebar";
import { explain } from "./ui/api";
import "./ui/styles.css";

const root = document.getElementById("app")!;
mini.ready().then(
  (init) => render(init.view?.id === "sidebar" || init.view?.slot === "sidebar-panel" ? <Sidebar /> : <App />, root),
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = explain(e); root.append(p); },
);
