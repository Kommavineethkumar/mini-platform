import "@mini/kit";
import { render } from "preact";
import { mini } from "@mini/sdk";
import { App } from "./App";
import { watchSeams } from "./seams";
import "./styles.css";

const root = document.getElementById("app")!;
mini.ready().then(
  () => { render(<App />, root); watchSeams(); },
  (e) => { root.innerHTML = ""; const p = document.createElement("p"); p.className = "boot-error"; p.textContent = e instanceof Error ? e.message : String(e); root.append(p); },
);
